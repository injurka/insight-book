import type { LocationQuery, RouteLocationNormalized, RouteLocationRaw } from 'vue-router'
import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import { useTracking } from '~/01.shared/composables/use-tracking'
import { AppRouteNames } from '~/01.shared/constants/routes'
import { getApiEndpointUrl, isTauri } from '~/01.shared/lib/env'
import { isProtectedRoute, shouldWaitForAuth } from '~/01.shared/lib/router-auth'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { bookQuery } from './book-navigation'

const MAIN_SCROLLER_SELECTOR = '.main-scroll-viewport'

interface ScrollPosition {
  main: number
  grid: number
}

const topPosition: ScrollPosition = { main: 0, grid: 0 }
const mainScrollPositions = new Map<string, ScrollPosition>()
let lastLibraryPath = '/'

export function libraryReturnPath() {
  return lastLibraryPath
}

let scrollRestorationRevision = 0

let pendingMainScrollTop: ScrollPosition | null = null

/** Скролл-контейнер приложения (.main-scroll-viewport из DefaultLayout, общий для всех страниц) */
function findScroller(): HTMLElement | null {
  return document.querySelector<HTMLElement>(MAIN_SCROLLER_SELECTOR)
}

/**
 * Восстанавливает scrollTop контейнера. Контент страницы может дорисоваться
 * позже (асинхронные данные, обложки) — тогда scrollTop клампится высотой
 * неполного контента. Поэтому повторяем попытку несколько кадров, пока
 * позиция не «приклеится».
 */
function restoreScrollTop(position: ScrollPosition): void {
  const revision = ++scrollRestorationRevision
  let attempts = 0
  const tick = () => {
    if (revision !== scrollRestorationRevision || attempts >= 30)
      return

    const scroller = findScroller()
    attempts++

    if (!scroller) {
      requestAnimationFrame(tick)

      return
    }

    const grid = scroller.querySelector<HTMLElement>('.library-scroll-viewport')
    const gridTop = grid?.scrollTop ?? 0

    if (scroller.scrollTop !== position.main || gridTop !== position.grid) {
      scroller.scrollTop = position.main

      if (grid && gridTop !== position.grid)
        grid.scrollTop = position.grid

      requestAnimationFrame(tick)
    }
  }

  tick()
}

/** Применяет позицию только после исчезновения предыдущей страницы. */
export function applyPendingMainScroll(): void {
  if (pendingMainScrollTop == null)
    return

  const top = pendingMainScrollTop
  pendingMainScrollTop = null

  restoreScrollTop(top)
}

export const router = createRouter({
  history: isTauri
    ? createWebHashHistory(import.meta.env.BASE_URL)
    : createWebHistory(import.meta.env.BASE_URL),

  scrollBehavior(to, from, savedPosition) {
    // Восстанавливаем сохраненную позицию при popstate («Назад»/«Вперед»)
    // либо при возврате с деталей книги на главную
    const isReturningToHomeFromBook = to.name === AppRouteNames.Home && from.name === AppRouteNames.BookInfo

    if (savedPosition || isReturningToHomeFromBook) {
      const top = mainScrollPositions.get(to.fullPath)

      if (top != null) {
        if (to.path === from.path)
          restoreScrollTop(top)
        else
          pendingMainScrollTop = top

        return
      }
    }

    if (to.path === from.path)
      restoreScrollTop(topPosition)
    else
      pendingMainScrollTop = topPosition
  },

  routes: [
    {
      path: '/sign-in',
      name: AppRouteNames.SignIn,
      component: async () => import('~/07.views/sign-in.vue'),
    },
    {
      path: '/api/auth/yandex/callback',
      name: 'YandexApiCallbackProxy',
      component: async () => import('~/07.views/auth/yandex/callback.vue'),
      beforeEnter: (to) => {
        const callbackUrl = getApiEndpointUrl(to.fullPath as `/${string}`)

        // The SPA received a callback that should have reached the API.
        // Reopening the same URL would reload the SPA indefinitely.
        if (new URL(callbackUrl).origin === window.location.origin) {
          return { name: AppRouteNames.YandexCallback, query: { oauth_error: 'api_unavailable' } }
        }

        window.location.replace(callbackUrl)

        return false
      },
    },
    {
      path: '/auth/yandex/callback',
      name: AppRouteNames.YandexCallback,
      component: async () => import('~/07.views/auth/yandex/callback.vue'),
    },
    {
      path: '/',
      name: AppRouteNames.Home,
      component: async () => import('~/07.views/index.vue'),
    },
    {
      path: '/book/:id',
      name: AppRouteNames.BookInfo,
      component: async () => import('~/07.views/book.vue'),
    },
    {
      path: '/reader',
      name: AppRouteNames.Reader,
      component: async () => import('~/07.views/reader.vue'),
    },
    {
      path: '/dictionary',
      name: AppRouteNames.Dictionary,
      component: async () => import('~/07.views/dictionary.vue'),
    },
    {
      path: '/dictionary/book/:bookId(\\d+)/deck',
      name: AppRouteNames.BookDeck,
      component: async () => import('~/07.views/book-deck.vue'),
    },
    {
      path: '/settings',
      name: AppRouteNames.Settings,
      component: async () => import('~/07.views/settings.vue'),
    },
    {
      path: '/limits',
      name: AppRouteNames.Limits,
      component: async () => import('~/07.views/limits.vue'),
    },
    {
      path: '/notebook',
      name: AppRouteNames.Notebook,
      component: async () => import('~/07.views/notebook.vue'),
    },
    {
      path: '/onboarding',
      name: AppRouteNames.Onboarding,
      component: async () => import('~/07.views/onboarding.vue'),
    },
    {
      path: '/about',
      name: AppRouteNames.About,
      component: async () => import('~/07.views/about.vue'),
    },
    {
      path: '/copyright',
      name: AppRouteNames.Copyright,
      component: async () => import('~/07.views/copyright.vue'),
    },
    {
      path: '/privacy',
      name: AppRouteNames.Privacy,
      component: async () => import('~/07.views/privacy.vue'),
    },
    {
      path: '/offer',
      name: AppRouteNames.Offer,
      component: async () => import('~/07.views/offer.vue'),
    },
  ],
})

const LAST_VIEW_QUERY_KEY = 'library_last_view_query'

registerSessionCleanup(() => {
  lastLibraryPath = '/'
  mainScrollPositions.clear()
  scrollRestorationRevision++
  pendingMainScrollTop = null

  try {
    localStorage.removeItem(LAST_VIEW_QUERY_KEY)
  }
  catch { /* Storage may be disabled. */ }
})

router.beforeEach((_to, from) => {
  scrollRestorationRevision++
  pendingMainScrollTop = null

  if (from.name === AppRouteNames.Home)
    lastLibraryPath = from.fullPath

  if (from.name) {
    const scroller = findScroller()

    if (scroller) {
      mainScrollPositions.set(from.fullPath, {
        main: scroller.scrollTop,
        grid: scroller.querySelector<HTMLElement>('.library-scroll-viewport')?.scrollTop ?? 0,
      })

      // Bound the history even when each search keystroke changes the query.
      if (mainScrollPositions.size > 100)
        mainScrollPositions.delete(mainScrollPositions.keys().next().value!)
    }
  }
})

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

async function loadCachedPluginFallback(pluginId: string): Promise<void> {
  try {
    const { getCachedPlugin } = await import('~/00.plugins/plugin-storage')
    const cached = await getCachedPlugin(pluginId)

    if (cached) {
      const { pluginManager } = await import('~/00.plugins/plugin-manager')
      await pluginManager.loadRemotePlugin(cached.manifestUrl, router)
    }
  }
  catch (err) {
    console.warn('[Router] Failed to load cached plugin for route:', err)
  }
}

async function resolvePluginRoute(to: RouteLocationNormalized): Promise<RouteLocationRaw> {
  try {
    const { setupPlugins } = await import('~/00.plugins/index')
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

    await authStore.loadUserPlugins()
  }
  catch (err) {
    console.warn('[Router] Failed to load user plugins for route:', err)
  }

  if (router.resolve(to.fullPath).matched.length > 0)
    return to.fullPath

  const pluginId = to.path.split('/')[2]

  if (pluginId)
    await loadCachedPluginFallback(pluginId)

  if (router.resolve(to.fullPath).matched.length > 0)
    return to.fullPath

  return { name: AppRouteNames.Home }
}

async function getLearningRedirect(to: RouteLocationNormalized, from: RouteLocationNormalized) {
  if (to.name !== AppRouteNames.Home || from.name || to.redirectedFrom || Object.keys(to.query).length || !todayEnabled())
    return null

  const { startDestination } = await import('./learning-start')

  return startDestination()
}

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
    return await resolvePluginRoute(to)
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
    try {
      localStorage.setItem(LAST_VIEW_QUERY_KEY, JSON.stringify(to.query))
    }
    catch { /* Navigation must work even when storage is disabled. */ }
  }
})

export default router
