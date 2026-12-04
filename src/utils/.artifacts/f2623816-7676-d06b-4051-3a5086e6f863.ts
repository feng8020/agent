/**
 * 环境常量
 *
 * `API_BASE_URL` 单独抽出，避免 `api/request.ts` 与 `utils/logReporter.ts`
 * 互相引用形成循环依赖：
 * - request.ts 通过 axios 拦截器上报日志；
 * - logReporter 不能用 axios 上报（否则会再次触发拦截器，无限递归），
 *   只能用原生 fetch，因此它不能 import request.ts 取这个常量。
 */
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api'
