import type { Pinia } from 'pinia'
import { addCollection } from '@iconify/vue'
import { PiniaColada, useQueryCache } from '@pinia/colada'
import { createHead } from '@unhead/vue/client'
import { createPinia } from 'pinia'
import { createApp, watch } from 'vue'
import { defaultRepositories, REPOS_INJECTION_KEY } from '~/00.plugins/di'
import { i18n, localePromise } from '~/00.plugins/i18n'
import { setupClientErrorTracking } from '~/00.plugins/sentry'
import { AppRoutePaths } from '~/01.shared/constants/routes'
import { vLongPress } from '~/01.shared/directives/v-long-press'
import { vRipple } from '~/01.shared/directives/v-ripple'
import { isTauri } from '~/01.shared/lib/env'
import { queryKeys } from '~/01.shared/lib/query-keys'
import router from '~/01.shared/lib/router'
import { configureApi } from '~/01.shared/services/api.service'
import { getAccessToken } from '~/01.shared/services/auth-session.service'
import { configureOfflineService } from '~/01.shared/services/offline.service'
import { configureOutboxService, outboxService } from '~/01.shared/services/outbox.service'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { useToastStore } from '~/01.shared/store/toast.store'
import App from './app.vue'
import '@injurka/insight-book-theme/styles/theme-variables.css'
import '~/assets/scss/global.scss'
import '~/assets/scss/normalize.scss'

async function bootstrap() {
  const app = createApp(App)
  const pinia = createPinia()
  const head = createHead()

  // 1. Directives & Core Plugins
  app.directive('ripple', vRipple)
  app.directive('longPress', vLongPress)

  app.use(pinia)
  app.use(PiniaColada)
  app.use(i18n)
  app.use(head)
  app.provide(REPOS_INJECTION_KEY, defaultRepositories)

  // 2. Critical path: init auth from cache & configure API
  const settingsStore = useGlobalSettingsStore()
  const authStore = useAuthStore()
  const toastStore = useToastStore()

  authStore.init()

  configureApi({
    getToken: () => getAccessToken(),
    getAppLanguage: () => settingsStore.appLanguage || null,
    getCustomLlm: () => settingsStore.customLlmConfig,
    onUnauthorized: () => authStore.expireSession(),
    onError: message => toastStore.error(message),
  })

  configureOfflineService({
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
        queryCache.invalidateQueries({ key: queryKeys.books.all }, false)

      if (touchedDomains.includes('dictionary')) {
        queryCache.invalidateQueries({ key: queryKeys.dictionary.all })
        queryCache.invalidateQueries({ key: queryKeys.decks.all })
      }

      if (touchedDomains.includes('highlights'))
        queryCache.invalidateQueries({ key: queryKeys.highlights.all })
    },
  })

  void outboxService.refreshPendingCount()

  setupMobileDevtools(settingsStore)

  // 3. Refresh auth in the background. The cached session is already available
  // through init(), so a slow or temporarily unavailable mobile network must
  // not keep the native WebView on the preloader.
  void authStore.checkAuth().catch((err: unknown) => console.warn('[bootstrap] Background auth check failed:', err))

  // 4. Router & Mount. Optional plugins are initialized after the first paint
  // so a broken plugin chunk cannot leave the native preloader on screen.
  app.use(router)
  setupClientErrorTracking(app, router)
  await Promise.all([router.isReady(), localePromise])
  app.mount('#app')
  document.getElementById('app-preloader')?.remove()

  // 5. Non-blocking Post-mount tasks
  initDeferredTasks(pinia)

  void import('~/00.plugins/index')
    .then(({ setupPlugins }) => setupPlugins(app, router))
    .catch(err => console.error('[bootstrap] Failed to setup plugins:', err))

  if (import.meta.env.DEV) {
    app.config.performance = true
  }
}

/** Настройка Eruda (девтулы для мобильного приложения, PWA и веб-окружения) */
function setupMobileDevtools(settingsStore: ReturnType<typeof useGlobalSettingsStore>) {
  void import('~/01.shared/services/eruda.service').then(({ setErudaEnabled }) => {
    watch(() => settingsStore.enableEruda, (enabled) => {
      void setErudaEnabled(enabled).catch((err: unknown) => {
        console.error('[Eruda] Failed to update developer console state:', err)
      })
    }, { immediate: true })
  }).catch((err: unknown) => {
    console.error('[Eruda] Failed to load developer console:', err)
  })
}

/** Фоновые неблокирующие задачи после монтирования */
function initDeferredTasks(pinia: Pinia) {
  // Обновления платформы (Tauri / PWA)
  setupPlatformUpdaters(pinia).catch((err: unknown) => console.warn('[bootstrap] Platform updater setup failed:', err))

  // Слушатели событий
  Promise.all([
    import('~/00.plugins/events/dictionary-events'),
    import('~/00.plugins/events/reader-events'),
  ]).then(([
    { setupDictionaryEvents },
    { setupReaderEvents },
  ]) => {
    void setupDictionaryEvents()
    void setupReaderEvents()
  }).catch(err => console.error('[bootstrap] Failed to setup events:', err))
}

/** Инициализаторы обновлений в зависимости от окружения */
async function setupPlatformUpdaters(pinia: Pinia) {
  if (isTauri) {
    const { initializeTauriUpdater } = await import('~/01.shared/services/tauri-update.service')
    initializeTauriUpdater(pinia)
  }
  else if ('serviceWorker' in navigator) {
    const { initializePwaUpdater } = await import('~/01.shared/services/pwa.service')
    initializePwaUpdater(pinia)
  }
}

function handleBootstrapFailure(err: unknown) {
  console.error('[bootstrap] Application startup failed:', err)
  const preloader = document.getElementById('app-preloader')

  if (!preloader)
    return

  const errorPanel = document.createElement('div')
  errorPanel.className = 'bootstrap-error'

  const message = document.createElement('p')
  message.textContent = 'Не удалось открыть InsightBook. Проверьте подключение и попробуйте ещё раз.'

  const retryButton = document.createElement('button')
  retryButton.type = 'button'
  retryButton.textContent = 'Обновить приложение'
  retryButton.addEventListener('click', () => window.location.reload())

  errorPanel.append(message, retryButton)
  preloader.replaceChildren(errorPanel)
}

void bootstrap().catch(handleBootstrapFailure)

// Предзагрузка иконочного бандла Iconify
import('~/assets/icons-bundle.json').then((module) => {
  addCollection(module.default)
})
