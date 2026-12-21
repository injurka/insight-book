import { createRouter, createWebHashHistory } from 'vue-router'
import { useAuthStore } from '~/01.shared/store/auth.store'

export const router = createRouter({
  history: createWebHashHistory(),
  scrollBehavior(to, from, saved) {
    if (saved)
      return saved

    if (to.path !== from.path)
      return { top: 0 }
  },
  routes: [
    { path: '/ai', name: 'ai', component: () => import('~/07.views/ai.vue'), meta: { requiresAuth: true } },
    { path: '/retention', name: 'retention', component: () => import('~/07.views/retention.vue'), meta: { requiresAuth: true } },
    { path: '/limits', name: 'limits', component: () => import('~/07.views/limits.vue'), meta: { requiresAuth: true } },
    { path: '/system', name: 'system', component: () => import('~/07.views/system.vue'), meta: { requiresAuth: true } },
    { path: '/imports', name: 'imports', component: () => import('~/07.views/imports.vue'), meta: { requiresAuth: true } },
    { path: '/audit', name: 'audit', component: () => import('~/07.views/audit.vue'), meta: { requiresAuth: true } },

    {
      path: '/login',
      name: 'login',
      component: () => import('~/07.views/login.vue'),
    },
    {
      path: '/',
      name: 'dashboard',
      component: () => import('~/07.views/dashboard.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/analytics',
      name: 'analytics',
      component: () => import('~/07.views/analytics.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/word-analysis-feedback',
      name: 'word-analysis-feedback',
      component: () => import('~/07.views/word-analysis-feedback.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/users',
      name: 'users',
      component: () => import('~/07.views/users.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/users/create',
      name: 'user-create',
      component: () => import('~/07.views/user-create.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/users/:id',
      name: 'user-edit',
      component: () => import('~/07.views/user-edit.vue'),
      meta: { requiresAuth: true },
      props: true,
    },
    {
      path: '/subscriptions',
      name: 'subscriptions',
      component: () => import('~/07.views/subscriptions.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/subscriptions/create',
      name: 'subscription-create',
      component: () => import('~/07.views/subscription-create.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/subscriptions/:id',
      name: 'subscription-edit',
      component: () => import('~/07.views/subscription-edit.vue'),
      meta: { requiresAuth: true },
      props: true,
    },
    {
      path: '/books/pending',
      name: 'books-pending',
      component: () => import('~/07.views/books-pending.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/books/public',
      name: 'books-public',
      component: () => import('~/07.views/books-public.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/plugins/pending',
      name: 'plugins-pending',
      component: () => import('~/07.views/plugins-pending.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/plugins',
      name: 'plugins-catalog',
      component: () => import('~/07.views/plugins-catalog.vue'),
      meta: { requiresAuth: true },
    },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()

  if (!auth.isReady)
    await auth.checkAuth()

  if (to.meta.requiresAuth && !auth.user)
    return { name: 'login' }

  if (to.name === 'login' && auth.user)
    return { name: 'dashboard' }
})

export default router
