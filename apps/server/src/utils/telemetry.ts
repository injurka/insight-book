import * as Sentry from '@sentry/bun'
import { APP_VERSION, NODE_ENV, SENTRY_DSN, SENTRY_ENVIRONMENT } from '../config'
import { logger } from './logger'

let initialized = false

export function initServerTelemetry(): void {
  if (initialized || !SENTRY_DSN)
    return

  Sentry.init({
    dsn: SENTRY_DSN,
    environment: SENTRY_ENVIRONMENT || NODE_ENV,
    release: APP_VERSION ? `insight-book-server@${APP_VERSION}` : undefined,
    tracesSampleRate: NODE_ENV === 'production' ? 0.1 : 1.0,
  })

  initialized = true
  logger.info({ environment: SENTRY_ENVIRONMENT || NODE_ENV }, '📡 GlitchTip/Sentry error tracking initialized')
}

export function captureServerException(error: unknown, context?: {
  requestId?: string
  userId?: number
  method?: string
  path?: string
  extra?: Record<string, unknown>
}): void {
  if (!initialized)
    return

  Sentry.withScope((scope) => {
    if (context?.requestId)
      scope.setTag('request_id', context.requestId)

    if (context?.method)
      scope.setTag('http.method', context.method)

    if (context?.path)
      scope.setTag('http.path', context.path)

    if (context?.userId)
      scope.setUser({ id: String(context.userId) })

    if (context?.extra)
      scope.setExtras(context.extra)

    Sentry.captureException(error)
  })
}

export async function flushServerTelemetry(timeoutMs = 2000): Promise<void> {
  if (!initialized)
    return

  try {
    await Sentry.flush(timeoutMs)
  }
  catch { }
}
