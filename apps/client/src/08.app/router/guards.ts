import type { LocationQuery, RouteLocationNormalized, Router } from 'vue-router'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { AppRouteNames } from '~/01.shared/constants/routes'
import { bookQuery } from '~/01.shared/lib/book-navigation'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useAuthStore } from '~/03.domain/session'
import { resolvePluginRoute } from './plugin-routes'
import { isProtectedRoute, shouldWaitForAuth } from './router-auth'
import { loadBookPage } from './routes'

const LAST_VIEW_QUERY_KEY = 'library_last_view_query'

function readLocalStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  }
  catch {
    return null
  }
}

function isSavedQuery(value: unknown): value is LocationQuery {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return false

  return Object.values(value).every(item => item === null || typeof item === 'string'
    || (Array.isArray(item) && item.every(entry => entry === null || typeof entry === 'string')))
}

function getOnboardingRedirect(toName: string | symbol | null | undefined, hasSeenOnboarding: boolean) {
  if (
    !hasSeenOnboarding
    && toName !== AppRouteNames.Onboarding
    && toName !== AppRouteNames.SignIn
    && toName !== AppRouteNames.YandexCallback
  ) {
    return { name: AppRouteNames.Onboarding }
  }

  return null
}

function todayEnabled() {
  try {
    return JSON.parse(readLocalStorage('global-built-in-plugin-overrides') || '{}')?.today === true
  }
  catch {
    return false
  }
}

function getSavedHomeQueryRedirect(toName: string | symbol | null | undefined, toQuery: LocationQuery, fromName: string | symbol | null | undefined) {
  if (toName === AppRouteNames.Home && Object.keys(toQuery).length === 0 && !fromName) {
    try {
      const savedQueryStr = readLocalStorage(LAST_VIEW_QUERY_KEY)

      if (savedQueryStr) {
        const savedQuery: unknown = JSON.parse(savedQueryStr)

        if (isSavedQuery(savedQuery) && Object.keys(savedQuery).length > 0)
          return { name: AppRouteNames.Home, query: savedQuery, replace: true }
      }
    }
    catch (e) {
      console.warn('Failed to parse saved query', e)
    }
  }

  return null
}

function getAuthRedirect(toName: string | symbol | null | undefined, isAuth: boolean, isSingleMode: boolean) {
  if (isAuth && toName === AppRouteNames.SignIn)
    return { name: AppRouteNames.Home }

  if (!isAuth && !isSingleMode && isProtectedRoute(toName))
    return { name: AppRouteNames.SignIn }

  return null
}

async function getLearningRedirect(to: RouteLocationNormalized, from: RouteLocationNormalized) {
  if (to.name !== AppRouteNames.Home || from.name || to.redirectedFrom || Object.keys(to.query).length || !todayEnabled())
    return null

  const { startDestination } = await import('./learning-start')

  return startDestination()
}

export function setupNavigationGuards(router: Router) {
  registerSessionCleanup(() => {
    try {
      localStorage.removeItem(LAST_VIEW_QUERY_KEY)
    }
    catch { /* Storage may be disabled. */ }
  })

  router.beforeEach(async (to, from) => {
    const authStore = useAuthStore()

    // `init()` restores the cached user synchronously, while `checkAuth()` is
    // already running in the background. Protected deep links must wait for
    // that refresh before their first API request; otherwise a reader opened
    // with F5 can fail to load its book and redirect to the home page.
    if (shouldWaitForAuth(to.name, authStore.isAuthReady, authStore.isAuthRefreshing))
      await authStore.checkAuth()

    const hasSeenOnboarding = readLocalStorage('insight_onboarding_completed') === 'true'

    const onboardingRedirect = getOnboardingRedirect(to.name, hasSeenOnboarding)

    if (onboardingRedirect) {
      const query = bookQuery(to)

      return query ? { ...onboardingRedirect, query } : onboardingRedirect
    }

    const destination = await getLearningRedirect(to, from)

    if (destination)
      return destination

    const savedQueryRedirect = getSavedHomeQueryRedirect(to.name, to.query, from.name)

    if (savedQueryRedirect)
      return savedQueryRedirect

    const authRedirect = getAuthRedirect(to.name, !!authStore.user, !!authStore.isSingleMode)

    if (authRedirect) {
      const query = bookQuery(to)

      return query ? { ...authRedirect, query } : authRedirect
    }

    if (to.matched.length === 0 && to.path.startsWith('/plugin/'))
      return await resolvePluginRoute(router, to)
  })

  router.afterEach((to, _from, failure) => {
    if (failure)
      return

    if (todayEnabled())
      void import('./learning-start').then(({ rememberDestination }) => rememberDestination(to)).catch(() => {})

    const { trackPageview, trackEvent } = useTracking()
    const pageviewPath = to.name === AppRouteNames.YandexCallback ? to.path : to.fullPath
    trackPageview(pageviewPath, String(to.name || ''))

    if (to.path.startsWith('/plugin/')) {
      const pluginId = to.path.split('/')[2]

      if (pluginId)
        trackEvent?.('plugin_opened', { pluginId })
    }

    if (to.name === AppRouteNames.Home) {
      void loadBookPage().catch(() => {})

      try {
        localStorage.setItem(LAST_VIEW_QUERY_KEY, JSON.stringify(to.query))
      }
      catch { /* Navigation must work even when storage is disabled. */ }
    }
  })
}
