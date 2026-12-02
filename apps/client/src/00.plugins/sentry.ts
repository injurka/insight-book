import type { App } from 'vue'
import type { Router } from 'vue-router'
import * as Sentry from '@sentry/vue'

let isInitialized = false

export function setupClientErrorTracking(app: App, router: Router): void {
  const dsn = (import.meta.env.VITE_SENTRY_DSN as string | undefined)?.trim()

  if (dsn && !isInitialized) {
    Sentry.init({
      app,
      dsn,
      environment: import.meta.env.MODE,
      release: import.meta.env.VITE_APP_VERSION
        ? `insight-book-client@${String(import.meta.env.VITE_APP_VERSION)}`
        : undefined,
      integrations: [Sentry.browserTracingIntegration({ router })],
      tracesSampleRate: import.meta.env.PROD ? 0.1 : 0,
    })
    isInitialized = true
  }

  const previousErrorHandler = app.config.errorHandler

  app.config.errorHandler = (err, instance, info) => {
    console.error('[Vue Error]', info, err)

    if (isInitialized) {
      Sentry.captureException(err, { extra: { componentInfo: info } })
    }

    if (previousErrorHandler) {
      previousErrorHandler(err, instance, info)
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('unhandledrejection', (event) => {
      console.error('[Unhandled Rejection]', event.reason)

      if (isInitialized) {
        Sentry.captureException(event.reason)
      }
    })
  }
}
