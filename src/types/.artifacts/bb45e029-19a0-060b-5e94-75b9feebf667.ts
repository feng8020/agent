/**
 * 日志域类型 —— 运维排查用的「访问与报错日志」
 *
 * 用途（对应需求）：
 * - 谁访问的        → userId / username / nickname
 * - 访问了什么      → action（可读操作名）/ method / path / pageUrl
 * - 是否有报错      → ok / statusCode
 * - 后端返回什么错  → errorCode / errorMessage / responseBody
 * - 前端输入了什么  → requestPayload（已脱敏、已截断）
 *
 * 约定：
 * - 后端 ID / 时间由服务端生成，前端上报时不带；
 * - 字段统一 camelCase，与后端 JSON 保持一致；
 * - 所有字符串字段在展示侧都按「可能为空」处理，不做非空断言。
 */

/** 日志类型：接口请求 / 页面访问 / 前端异常 */
export type LogKind = 'request' | 'page' | 'error'

/**
 * 单条日志（查询接口返回）
 *
 * 注意：id 与 createdAt 由后端生成；ip 由后端从请求中采集。
 */
export interface LogEntry {
  id: string
  createdAt: string
  kind: LogKind

  /** 谁访问的 */
  userId: string
  username: string
  nickname: string

  /** 访问了什么 */
  action: string
  method: string
  path: string
  pageUrl: string
  conversationId: string

  /** 是否报错 + 状态码 */
  ok: boolean
  statusCode: number

  /** 后端返回的错误信息 */
  errorCode: string
  errorMessage: string

  /** 前端提交的内容（JSON 字符串，已脱敏 / 截断） */
  requestPayload: string
  /** 后端返回的内容（JSON 字符串，已截断） */
  responseBody: string

  /** 耗时（毫秒） */
  durationMs: number
  userAgent: string
  ip: string
}

/** 前端上报体（不含服务端生成的字段） */
export type LogCreatePayload = Omit<LogEntry, 'id' | 'createdAt' | 'ip'>

/** 上报请求体：批量提交，减少请求数 */
export interface CreateLogsRequest {
  logs: LogCreatePayload[]
}

/** 日志查询参数 */
export interface LogListParams {
  page?: number
  pageSize?: number
  /** 关键字：匹配 action / path / errorMessage / username */
  keyword?: string
  /** 只看报错 */
  onlyError?: boolean
  /** 按类型过滤 */
  kind?: LogKind | ''
}

/** 日志查询结果 */
export interface LogListResult {
  total: number
  page: number
  pageSize: number
  list: LogEntry[]
}
