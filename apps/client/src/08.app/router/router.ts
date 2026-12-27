import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import { isTauri } from '~/01.shared/lib/env'
import { setupNavigationGuards } from './guards'
import { routes } from './routes'
import { scrollBehavior, setupScrollHistory } from './scroll'

export const router = createRouter({
  history: isTauri
    ? createWebHashHistory(import.meta.env.BASE_URL)
    : createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior,
})

setupScrollHistory(router)
setupNavigationGuards(router)

export { applyPendingMainScroll } from './scroll'
export default router
