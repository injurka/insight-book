import type { RouteLocationNormalized, RouteLocationRaw, Router } from 'vue-router'
import { AppRouteNames } from '~/01.shared/constants/routes'
import { useAuthStore } from '~/03.domain/session'

export async function resolvePluginRoute(router: Router, to: Pick<RouteLocationNormalized, 'fullPath'>): Promise<RouteLocationRaw> {
  try {
    const { setupPlugins } = await import('~/08.app/plugins/index')
    await setupPlugins(null, router)
  }
  catch (err) {
    console.warn('[Router] Failed to load static plugins for route:', err)
  }

  if (router.resolve(to.fullPath).matched.length > 0)
    return to.fullPath

  const authStore = useAuthStore()

  try {
    if (!authStore.isAuthReady || authStore.isAuthRefreshing)
      await authStore.checkAuth()

    await authStore.activateSession()
  }
  catch (err) {
    console.warn('[Router] Failed to load user plugins for route:', err)
  }

  if (router.resolve(to.fullPath).matched.length > 0)
    return to.fullPath

  return { name: AppRouteNames.Home }
}
