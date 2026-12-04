/**
 * 路由与登录守卫 —— 现有 AI Chat 应用（保持不变）
 *
 * - 公开：/login、/register
 * - 需登录：/chat（未登录重定向到 /login，不显示 403 页面）
 *
 * 隐藏页（不提供任何界面入口，只能在地址栏手动输入）：
 * - /log                  访问日志（谁访问了什么 / 有没有报错 / 前端输入了什么）
 *
 * 说明：/log 需要登录，但不加任何导航按钮 —— 它是排查用的运维页面，
 * 不应该出现在产品界面上（需求明确「不在页面上显示」）。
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
     * 只能在地址栏输入 /#/log 进入，界面不提供任何入口。
     * 需要登录：日志里含用户身份与请求内容，不能匿名查看。
     */
    path: '/log',
    name: 'log',
    component: () => import('@/views/LogView.vue'),
    meta: { requiresAuth: true }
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
