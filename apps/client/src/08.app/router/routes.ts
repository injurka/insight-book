import type { RouteRecordRaw } from 'vue-router'
import { AppRouteNames } from '~/01.shared/constants/routes'
import { getApiEndpointUrl } from '~/01.shared/lib/env'

export const loadBookPage = () => import('~/07.views/book.vue')

export const routes: RouteRecordRaw[] = [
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
    component: loadBookPage,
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
]
