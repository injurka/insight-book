import type { RouteLocationNormalized, RouteLocationRaw, Router } from 'vue-router'
import { AppRouteNames } from '~/01.shared/constants/routes'
import { useAuthStore } from '~/03.domain/session'

async function loadCachedPluginFallback(router: Router, pluginId: string): Promise<void> {
  try {
    const { getCachedPlugin } = await import('~/03.domain/plugin/storage')
    const cached = await getCachedPlugin(pluginId)

    if (cached) {
      const { pluginManager } = await import('~/08.app/plugins/plugin-manager')
      await pluginManager.loadRemotePlugin(cached.manifestUrl, router)
    }
  }
  catch (err) {
    console.warn('[Router] Failed to load cached plugin for route:', err)
  }
}

export async function resolvePluginRoute(router: Router, to: RouteLocationNormalized): Promise<RouteLocationRaw> {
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

  const pluginId = to.path.split('/')[2]

  if (pluginId)
    await loadCachedPluginFallback(router, pluginId)

  if (router.resolve(to.fullPath).matched.length > 0)
    return to.fullPath

  return { name: AppRouteNames.Home }
}
