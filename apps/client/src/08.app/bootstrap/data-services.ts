import type { Router } from 'vue-router'
import { useQueryCache } from '@pinia/colada'
import { configureOfflineService } from '~/00.infrastructure/database/offline.service'
import { configureApi } from '~/00.infrastructure/http/api.service'
import { getAccessToken } from '~/00.infrastructure/http/auth-session.service'
import { configureOutboxService, outboxService } from '~/00.infrastructure/outbox/outbox.service'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { AppRoutePaths } from '~/01.shared/constants/routes'
import { queryKeys, scopedQueryFilter } from '~/01.shared/lib/query-keys'
import { useToastStore } from '~/01.shared/notifications/toast.store'
import { useAuthStore } from '~/03.domain/session'
import { useGlobalSettingsStore } from '~/03.domain/settings'

export function setupDataServices(router: Router) {
  const settingsStore = useGlobalSettingsStore()
  const authStore = useAuthStore()
  const toastStore = useToastStore()

  const { trackEvent } = useTracking()
  const stopTracking = toastStore.$onAction(({ name, args }) => {
    if (name === 'error')
      trackEvent('app_error', { message: args[0] })
  })

  authStore.init()

  configureApi({
    getToken: () => getAccessToken(),
    getAppLanguage: () => settingsStore.appLanguage || null,
    getCustomLlm: () => settingsStore.customLlmConfig,
    onUnauthorized: () => authStore.expireSession(),
    onError: message => toastStore.error(message),
  })

  configureOfflineService({
    getLanguage: () => settingsStore.appLanguage,
    onQuotaExceeded: () => {
      toastStore.error('Память устройства переполнена! Очистите кэш.', {
        expire: 8000,
        action: {
          label: 'Очистить кэш',
          onClick: () => {
            void router.push(AppRoutePaths.Settings)
          },
        },
      })
    },
  })

  const queryCache = useQueryCache()

  configureOutboxService({
    onSynced: ({ touchedDomains }) => {
      // Progress is already reflected in the reader and local cache.
      if (touchedDomains.includes('books'))
        queryCache.invalidateQueries(scopedQueryFilter(queryKeys.books.all), false)

      if (touchedDomains.includes('dictionary')) {
        queryCache.invalidateQueries(scopedQueryFilter(queryKeys.dictionary.all))
        queryCache.invalidateQueries(scopedQueryFilter(queryKeys.decks.all))
      }

      if (touchedDomains.includes('highlights'))
        queryCache.invalidateQueries(scopedQueryFilter(queryKeys.highlights.all))
    },
  })

  void outboxService.refreshPendingCount()

  return { authStore, settingsStore, stopTracking }
}
