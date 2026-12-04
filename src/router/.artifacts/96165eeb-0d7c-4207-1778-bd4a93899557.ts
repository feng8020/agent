/**
 * 路由与登录守卫 —— 现有 AI Chat 应用
 *
 * - 公开：/login、/register
 * - 需登录：/chat（未登录重定向到 /login，不显示 403 页面）
 *
 * 隐藏页（不提供任何界面入口，只能在地址栏手动输入）：
 * - /log                  访问日志（谁访问了什么 / 有没有报错 / 前端输入了什么）
 *
 * 关于 /log 的登录要求（重要，改动前请先看这段）：
 *
 *   该页面**不要求登录**。原因：日志是用来排查问题的，登录失败本身就是最需要
 *   排查的场景之一；如果连日志页都要先登录，出问题时反而进不去看。
 *   后端 `GET /api/log/list` 也已同步改为匿名可读（见 backend/API-log.md）。
 *
 *   ⚠️ 安全代价：能访问该端口的人都能看到所有用户的 username / IP /
 *   请求参数（含聊天 prompt）与后端返回体。因此它**不提供任何界面入口**，
 *   只在地址栏手动输入 `/#/log` 才能进。
 *
 *   若将来要收口为「必须登录」：
 *     1. 给下面的 /log 路由加回 `meta: { requiresAuth: true }`
 *     2. 后端 backend/router/log.go 给 GET /log/list 挂回 middleware.Auth()
 *   两边必须同时改，只改一边会导致「页面进得去但接口 401」或反之。
 */
import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { reportLog } from '@/utils/logReporter'

declare module 'vue-router' {
  interface RouteMeta {
    /** 需要登录 */
    requiresAuth?: boolean
    /** 仅未登录可访问 */
    guestOnly?: boolean
  }
}

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    redirect: '/chat'
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { guestOnly: true }
  },
  {
    path: '/register',
    name: 'register',
    component: () => import('@/views/RegisterView.vue'),
    meta: { guestOnly: true }
  },
  {
    path: '/chat/:conversationId?',
    name: 'chat',
    component: () => import('@/views/ChatView.vue'),
    meta: { requiresAuth: true }
  },
  {
    /**
     * 访问日志（隐藏页）
     *
     * 只能在地址栏输入 `/#/log` 进入，界面不提供任何入口。
     * 不设 requiresAuth：未登录也必须能打开（见文件顶部说明）。
     */
    path: '/log',
    name: 'log',
    component: () => import('@/views/LogView.vue')
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/chat'
  }
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 })
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  await auth.ensureInitialized()

  if (to.meta.requiresAuth && !auth.isAuthenticated) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }

  if (to.meta.guestOnly && auth.isAuthenticated) {
    return { name: 'chat' }
  }

  return true
})

/**
 * 页面访问日志
 *
 * 记录「谁在什么时候打开了哪个页面」，用于还原用户操作路径。
 * /log 自身的访问由 utils/logReporter 统一跳过（避免每次刷新日志页都产生新日志）。
 */
router.afterEach((to, _from, failure) => {
  if (failure) return

  reportLog({
    kind: 'page',
    action: `访问页面 ${typeof to.name === 'string' ? to.name : to.path}`,
    method: 'GET',
    path: to.fullPath,
    ok: true
  })
})

export default router
