/**
 * 日志查询接口
 *
 * 对应的后端接口（**尚未实现，需 Backend Agent 补齐**）：
 *
 *   GET /log/list?page=1&pageSize=20&keyword=&onlyError=true&kind=request
 *   → { "code": 200, "data": { "total": 0, "page": 1, "pageSize": 20, "list": [LogEntry] } }
 *
 * 上报接口不使用 axios（见 utils/logReporter 的说明），因此本文件只做查询。
 */
import type { ApiResponse } from '@/types'
import type { LogKind, LogEntry, LogListParams, LogListResult } from '@/types/log'
import { http, normalizeId } from './request'

/** 后端原始日志结构（id 可能为 number，时间字段可能缺省） */
interface RawLog {
  id?: number | string | null
  createdAt?: string
  kind?: string
  userId?: number | string | null
  username?: string
  nickname?: string
  action?: string
  method?: string
  path?: string
  pageUrl?: string
  conversationId?: number | string | null
  ok?: boolean
  statusCode?: number
  errorCode?: string | number
  errorMessage?: string
  requestPayload?: string
  responseBody?: string
  durationMs?: number
  userAgent?: string
  ip?: string
}

/** 后端原始分页结构 */
interface RawLogList {
  total?: number
  page?: number
  pageSize?: number
  list?: RawLog[] | null
}

const KINDS: readonly string[] = ['request', 'page', 'error']

const toText = (value: unknown): string => (typeof value === 'string' ? value : '')

const toCount = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0

/** 归一化日志类型（未知值按接口请求处理） */
const toKind = (value: unknown): LogKind =>
  typeof value === 'string' && KINDS.includes(value) ? (value as LogKind) : 'request'

/** 归一化单条日志 */
const normalizeLog = (raw: RawLog): LogEntry => ({
  id: normalizeId(raw.id),
  createdAt: toText(raw.createdAt),
  kind: toKind(raw.kind),
  userId: normalizeId(raw.userId),
  username: toText(raw.username),
  nickname: toText(raw.nickname),
  action: toText(raw.action),
  method: toText(raw.method),
  path: toText(raw.path),
  pageUrl: toText(raw.pageUrl),
  conversationId: normalizeId(raw.conversationId),
  ok: raw.ok === true,
  statusCode: toCount(raw.statusCode),
  errorCode: raw.errorCode === undefined ? '' : String(raw.errorCode),
  errorMessage: toText(raw.errorMessage),
  requestPayload: toText(raw.requestPayload),
  responseBody: toText(raw.responseBody),
  durationMs: toCount(raw.durationMs),
  userAgent: toText(raw.userAgent),
  ip: toText(raw.ip)
})

/**
 * 查询日志列表
 *
 * 该请求本身不会再被记录（utils/logReporter 会跳过含 `/log` 的路径），
 * 否则每次刷新日志页都会产生一条新日志。
 */
export const listLogs = async (params: LogListParams = {}): Promise<LogListResult> => {
  const query: Record<string, string | number | boolean> = {}

  if (params.page && params.page > 0) query.page = params.page
  if (params.pageSize && params.pageSize > 0) query.pageSize = params.pageSize
  if (params.keyword && params.keyword.trim()) query.keyword = params.keyword.trim()
  if (params.onlyError) query.onlyError = true
  if (params.kind) query.kind = params.kind

  const { data } = await http.get<ApiResponse<RawLogList>>('/log/list', { params: query })
  const payload = data?.data

  return {
    total: toCount(payload?.total),
    page: toCount(payload?.page),
    pageSize: toCount(payload?.pageSize),
    list: Array.isArray(payload?.list) ? payload.list.map((item) => normalizeLog(item)) : []
  }
}
