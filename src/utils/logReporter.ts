/**
 * 日志上报器
 *
 * 设计要点（每一条都是为了不把「记日志」变成新的故障源）：
 * 1. 用原生 fetch 上报，**不能**用 axios 实例 —— 否则拦截器会再次调用本模块，无限递归；
 * 2. 自身路径含 `/log` 的请求直接跳过，避免自我记录；
 * 3. 上报失败一律静默吞掉，绝不抛出、不弹提示、不影响业务请求；
 * 4. 队列 + 合并窗口，避免每个请求都单独发一次上报；
 * 5. 敏感字段（password / token / authorization …）脱敏后再上报；
 * 6. 用户身份从 localStorage 读取（不 import Pinia store），
 *    避免 reporter → store → api → request → reporter 的循环依赖。
 */
import type { LogCreatePayload, LogKind } from '@/types/log'
import { API_BASE_URL } from '@/utils/env'
import { getStoredUser, getToken } from '@/utils/session'

/** 合并窗口：窗口内产生的日志一次性上报 */
const FLUSH_DELAY = 800

/** 单次上报最大条数 */
const MAX_BATCH = 20

/** 队列上限（超出丢弃最旧的，防止长时间离线时内存膨胀） */
const MAX_QUEUE = 200

/** 单个文本字段最大长度，避免把整个响应体塞进数据库 */
const MAX_TEXT = 2000

/** 敏感字段名（对象 key 命中即整体替换为 ***） */
const SENSITIVE_KEY = /^(password|passwd|pwd|token|accessToken|refreshToken|authorization|secret|credential|cookie|session|apiKey|api_key)$/i

/** 上报入参：由调用方（axios 拦截器 / 路由守卫 / SSE 请求）组装 */
export interface LogInput {
  kind: LogKind
  /** 可读操作名，如「登录」「读取测试历史」 */
  action: string
  /** 接口路径或页面路径 */
  path: string
  method?: string
  pageUrl?: string
  conversationId?: string
  /** 本次是否成功 */
  ok: boolean
  statusCode?: number
  errorCode?: string | number
  /** 后端返回的错误信息（这是排查的关键字段） */
  errorMessage?: string
  /** 前端提交的内容（会自动脱敏 + 截断） */
  requestPayload?: unknown
  /** 后端返回的内容（会自动截断） */
  responseBody?: unknown
  durationMs?: number
}

interface ActionRule {
  method: string
  pattern: RegExp
  name: string
}

/**
 * 操作名映射
 *
 * 目的是把 `GET /test/runs` 这类技术路径翻译成「读取测试历史」，
 * 便于在日志页直接看出用户做了什么。未命中时回退为 `METHOD path`。
 */
const ACTION_RULES: readonly ActionRule[] = [
  { method: 'POST', pattern: /^\/auth\/user\/login$/, name: '登录' },
  { method: 'POST', pattern: /^\/auth\/register$/, name: '注册' },
  { method: 'POST', pattern: /^\/auth\/logout$/, name: '退出登录' },
  { method: 'GET', pattern: /^\/chat\/conversations$/, name: '读取会话列表' },
  { method: 'POST', pattern: /^\/chat\/conversations$/, name: '新建会话' },
  { method: 'PATCH', pattern: /^\/chat\/conversations\/[^/]+$/, name: '重命名会话' },
  { method: 'DELETE', pattern: /^\/chat\/conversations\/[^/]+$/, name: '删除会话' },
  { method: 'GET', pattern: /^\/chat\/conversations\/[^/]+\/messages$/, name: '读取消息列表' },
  { method: 'GET', pattern: /^\/chat\/conversations\/[^/]+\/active-run$/, name: '查询活动任务' },
  { method: 'POST', pattern: /^\/chat\/run\/[^/]+\/stop$/, name: '停止生成' },
  { method: 'POST', pattern: /^\/messages\/assistant$/, name: '创建 AI 消息' },
  { method: 'PATCH', pattern: /^\/messages\/[^/]+$/, name: '编辑消息' },
  { method: 'DELETE', pattern: /^\/conversations\/[^/]+\/messages$/, name: '删除后续消息' },
  { method: 'GET', pattern: /^\/project\/[^/]+\/status$/, name: '查询项目产出状态' },
  { method: 'GET', pattern: /^\/test\/runs$/, name: '读取测试历史' },
  { method: 'GET', pattern: /^\/test\/latest-run$/, name: '读取最近测试' },
  { method: 'GET', pattern: /^\/test\/runs\/[^/]+$/, name: '读取测试详情' },
  { method: 'GET', pattern: /^\/test\/artifacts\/[^/]+\/download$/, name: '下载测试产物' },
  { method: 'GET', pattern: /^\/log\/list$/, name: '读取访问日志' }
]

/** 把 method + 路径翻译成可读操作名 */
export const describeAction = (method: string, path: string): string => {
  const upper = method.toUpperCase()
  const matched = ACTION_RULES.find(
    (rule) => rule.method === upper && rule.pattern.test(path)
  )
  return matched ? matched.name : `${upper} ${path}`
}

/** 递归脱敏（深度上限 4，防止畸形结构导致栈溢出） */
const maskValue = (value: unknown, depth: number): unknown => {
  if (depth > 4) return '…'
  if (value === null || value === undefined) return value

  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => maskValue(item, depth + 1))
  }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    const masked: Record<string, unknown> = {}

    Object.keys(record).forEach((key) => {
      masked[key] = SENSITIVE_KEY.test(key) ? '***' : maskValue(record[key], depth + 1)
    })

    return masked
  }

  return value
}

/**
 * 任意值 → 截断后的文本
 *
 * 关键：axios 在**响应阶段**提供的 `config.data` 往往已被 transformRequest
 * 序列化成 JSON 字符串。若只对对象脱敏，登录密码会以明文落库，
 * 因此字符串形态的 JSON 也必须解析后再脱敏。
 */
const toText = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return ''

  if (typeof FormData !== 'undefined' && value instanceof FormData) return '[FormData]'
  if (value instanceof Blob) return `[Blob ${value.size} bytes]`

  if (typeof value === 'string') {
    const trimmed = value.trim()

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return JSON.stringify(maskValue(JSON.parse(trimmed), 0)).slice(0, MAX_TEXT)
      } catch {
        // 不是合法 JSON：按原文处理
      }
    }

    return value.slice(0, MAX_TEXT)
  }

  try {
    return JSON.stringify(maskValue(value, 0)).slice(0, MAX_TEXT)
  } catch {
    return ''
  }
}

/** 当前页面地址（hash 路由：pathname + hash 才是用户看到的页面） */
const currentPageUrl = (): string => {
  try {
    return `${window.location.pathname}${window.location.hash}`
  } catch {
    return ''
  }
}

/** 读取 UA（隐私模式下可能抛错） */
const currentUserAgent = (): string => {
  try {
    return navigator.userAgent.slice(0, 300)
  } catch {
    return ''
  }
}

/** 组装上报体，补齐身份与 UA */
const buildPayload = (input: LogInput): LogCreatePayload => {
  const user = getStoredUser()

  return {
    kind: input.kind,
    userId: user?.id ?? '',
    username: user?.username ?? '',
    nickname: user?.nickname ?? '',
    action: input.action,
    method: input.method ? input.method.toUpperCase() : '',
    path: input.path,
    pageUrl: input.pageUrl ?? currentPageUrl(),
    conversationId: input.conversationId ?? '',
    ok: input.ok,
    statusCode: input.statusCode ?? 0,
    errorCode: input.errorCode === undefined ? '' : String(input.errorCode),
    errorMessage: (input.errorMessage ?? '').slice(0, MAX_TEXT),
    requestPayload: toText(input.requestPayload),
    responseBody: toText(input.responseBody),
    durationMs: input.durationMs ?? 0,
    userAgent: currentUserAgent()
  }
}

const queue: LogCreatePayload[] = []

let flushTimer: number | null = null
let flushing = false

const flush = async (): Promise<void> => {
  if (flushing || queue.length === 0) return

  flushing = true
  const batch = queue.splice(0, MAX_BATCH)
  const token = getToken()

  try {
    await fetch(`${API_BASE_URL}/log`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({ logs: batch }),
      // 页面关闭时尽量把最后一批送出去
      keepalive: true
    })
  } catch {
    // 静默：日志上报失败不能影响业务，也不能递归上报
  } finally {
    flushing = false
    if (queue.length > 0) scheduleFlush()
  }
}

const scheduleFlush = (): void => {
  if (flushTimer !== null) return

  flushTimer = window.setTimeout(() => {
    flushTimer = null
    void flush()
  }, FLUSH_DELAY)
}

/**
 * 记录一条日志
 *
 * 只入队，不等待结果；调用方无需 await，也拿不到失败（故意的）。
 */
export const reportLog = (input: LogInput): void => {
  // 日志接口自身的请求不上报，避免自我循环
  if (input.path.includes('/log')) return

  queue.push(buildPayload(input))

  if (queue.length > MAX_QUEUE) {
    queue.splice(0, queue.length - MAX_QUEUE)
  }

  scheduleFlush()
}

/** 立即上报（页面卸载前调用） */
export const flushLogs = (): void => {
  void flush()
}
