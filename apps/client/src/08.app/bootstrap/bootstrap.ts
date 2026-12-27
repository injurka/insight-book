import type { Component } from 'vue'
import { PiniaColada } from '@pinia/colada'
import { createHead } from '@unhead/vue/client'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { vLongPress } from '~/01.shared/directives/v-long-press'
import { vRipple } from '~/01.shared/directives/v-ripple'
import { i18n, localePromise } from '~/01.shared/locales/i18n'
import { provideRepositories } from '~/03.domain/repositories'
import { createRepositories } from '../providers/repositories'
import { provideSession } from '../providers/session'
import router from '../router/router'
import { setupDataServices } from './data-services'
import { initDeferredTasks, setupMobileDevtools } from './deferred'
import { setupClientErrorTracking } from './sentry'

export async function bootstrap(App: Component) {
  const app = createApp(App)
  const pinia = createPinia()
  const head = createHead()
  const lifetime = new AbortController()
  app.onUnmount(() => lifetime.abort())

  // Directives & Core Plugins
  app.directive('ripple', vRipple)
  app.directive('longPress', vLongPress)

  app.use(pinia)
  app.use(PiniaColada)
  app.use(i18n)
  app.use(head)
  const defaultRepositories = createRepositories()
  provideRepositories(app, pinia, defaultRepositories)

  provideSession(
    app,
    pinia,
    router,
    defaultRepositories,
  )

  const { authStore, settingsStore, stopTracking } = setupDataServices(router)
  app.onUnmount(stopTracking)
  setupMobileDevtools(settingsStore, lifetime.signal)

  // Refresh auth in the background. The cached session is already available
  // through init(), so a slow or temporarily unavailable mobile network must
  // not keep the native WebView on the preloader.
  void authStore.checkAuth().catch((err: unknown) => console.warn('[bootstrap] Background auth check failed:', err))

  // Router & Mount. Optional plugins are initialized after the first paint
  // so a broken plugin chunk cannot leave the native preloader on screen.
  app.use(router)
  setupClientErrorTracking(app, router)
  await Promise.all([router.isReady(), localePromise])
  app.mount('#app')
  document.getElementById('app-preloader')?.remove()

  // Non-blocking Post-mount tasks
  initDeferredTasks(pinia, lifetime.signal)

  void import('~/08.app/plugins/index')
    .then(({ setupPlugins }) => {
      if (!lifetime.signal.aborted)
        return setupPlugins(app, router)
    })
    .catch(err => console.error('[bootstrap] Failed to setup plugins:', err))

  if (import.meta.env.DEV) {
    app.config.performance = true
  }
}
