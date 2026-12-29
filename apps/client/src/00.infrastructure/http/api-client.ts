import type { UploadProgress } from '~/01.shared/types/models'
import { ofetch } from 'ofetch'
import { API_URL, isTauri } from '~/01.shared/lib/env'
import { i18n } from '~/01.shared/locales/i18n'
import { createApiFetch } from './api-transport.service'
import { AuthSessionManager, getAccessToken } from './auth-session.service'

export type { ApiRequestOptions, SentenceAnalysisRefreshOptions } from '~/01.shared/types/requests'

declare module 'ofetch' {
  interface FetchOptions {
    withLlm?: boolean
    silentErrors?: boolean
    requestStartedAt?: number
    onUploadProgress?: (progress: UploadProgress) => void
  }
}

export const BASE_API_URL = API_URL
export const REQUEST_TIMEOUT_MS = 20_000
let apiFetchImplementation: ReturnType<AuthSessionManager['wrap']> | null = null
let sessionManager: AuthSessionManager | null = null

export function getAuthSessionManager(): AuthSessionManager {
  sessionManager ??= new AuthSessionManager(createApiFetch(), BASE_API_URL)

  return sessionManager
}

function requestDuration(startedAt?: number): number | undefined {
  if (startedAt === undefined)
    return undefined

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now()

  return Math.max(0, now - startedAt)
}

function getDiagnosticUrl(requestValue: RequestInfo | URL, baseUrl?: string): string {
  const rawUrl = requestValue instanceof Request ? requestValue.url : String(requestValue)

  try {
    const url = new URL(rawUrl, baseUrl || window.location.origin)

    if (url.pathname === '/api/auth/status')
      url.searchParams.delete('session_id')

    return url.href
  }
  catch {
    return rawUrl
  }
}

export interface CustomLlmConfig {
  url: string
  key: string
  model: string
}

export interface ApiProviders {
  getToken?: () => string | null
  getAppLanguage?: () => string | null
  getCustomLlm?: () => CustomLlmConfig | null
  onUnauthorized?: () => void
  onError?: (message: string) => void
}

function readStoredLanguage(): string | null {
  try {
    const savedLang = localStorage.getItem('global-app-language')

    return savedLang ? savedLang.replace(/^"|"$/g, '') : null
  }
  catch {
    return null
  }
}

export const providers: Required<ApiProviders> = {
  getToken: () => getAccessToken(),
  getAppLanguage: readStoredLanguage,
  getCustomLlm: () => null,
  onUnauthorized: () => { },
  onError: () => { },
}

export function configureApi(overrides: ApiProviders) {
  Object.assign(providers, overrides)
}

export function fetchWithSession(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  apiFetchImplementation ??= getAuthSessionManager().wrap(() => providers.getToken())

  return apiFetchImplementation(input, init)
}

export const request = ofetch.create({
  baseURL: BASE_API_URL,
  // A mobile WebView can keep a dead TCP connection pending indefinitely.
  // Bound requests with a client timeout (combined with any caller AbortSignal
  // in createApiFetch) so screens can fall back to their repository/offline path.
  timeout: REQUEST_TIMEOUT_MS,
  async onRequest({ options }) {
    options.headers = new Headers(options.headers || {})
    options.requestStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()

    const token = providers.getToken()

    if (token)
      options.headers.set('Authorization', `Bearer ${token}`)

    const appLanguage = providers.getAppLanguage()

    if (appLanguage)
      options.query = { targetLang: appLanguage, ...options.query }

    const customLlm = options.withLlm ? providers.getCustomLlm() : null

    if (customLlm) {
      options.headers.set('X-Custom-Llm-Url', customLlm.url)
      options.headers.set('X-Custom-Llm-Key', customLlm.key)
      options.headers.set('X-Custom-Llm-Model', customLlm.model)
    }
  },
  // eslint-disable-next-line complexity
  async onResponseError({ request: failedRequest, response, options }) {
    const data = response._data || {}
    const errCode = data.code
    let errMessage = String(data?.message || data?.error || (response?.status ? `HTTP ${response.status} ${response.statusText || ''}` : 'Unknown error'))

    function setServerError() {
      const isLlmError = options?.withLlm || (typeof errMessage === 'string' && (errMessage.includes('LLM') || errMessage.includes('AI')))
      errMessage = isLlmError
        ? (i18n.global.t('errors.aiServer'))
        : (i18n.global.t('errors.server500'))
    }

    function localizeResponseError() {
      const details = data?.details || {}

      if (errCode && i18n.global.te(`errors.api.${errCode}`))
        errMessage = i18n.global.t(`errors.api.${errCode}`, details)
      else if (errCode && i18n.global.te(`errors.${errCode}`))
        errMessage = i18n.global.t(`errors.${errCode}`, details)
      else if (response.status === 500)
        setServerError()
    }

    localizeResponseError()

    if (!options.silentErrors || errCode !== 'WORD_NOT_FOUND') {
      console.error('[API] Request failed', {
        method: options.method || 'GET',
        url: getDiagnosticUrl(failedRequest, options.baseURL),
        status: response.status,
        code: errCode || null,
      })
    }

    if (!options?.silentErrors) {
      providers.onError(errMessage)

      if (response?.status === 401 && (!isTauri || providers.getToken()) && !/^.*\/api\/auth\/(?:session\/|login|register|send-code|status|yandex)/.test(String(failedRequest)))
        providers.onUnauthorized()
    }

    const customError = new Error(errMessage) as Error & { code?: string, status?: number, retryAfter?: string, details?: Record<string, unknown> }

    const retryAfter = response?.headers?.get('Retry-After')

    if (retryAfter)
      customError.retryAfter = retryAfter

    if (errCode)
      customError.code = errCode

    if (response?.status)
      customError.status = response.status

    if (data?.details)
      customError.details = data.details

    throw customError
  },
  // eslint-disable-next-line complexity
  async onRequestError({ request: failedRequest, error, options }) {
    let errMessage = typeof error?.message === 'string' ? error.message : String(error || '')
    const durationMs = requestDuration(options.requestStartedAt)
    const timeoutMs = typeof options.timeout === 'number' ? options.timeout : REQUEST_TIMEOUT_MS
    const isAbort = error?.name === 'AbortError' || errMessage.toLowerCase().includes('abort') || errMessage.toLowerCase().includes('cancel')
    const normalizedError = errMessage.toLowerCase()
    const isTimeout = error?.name === 'TimeoutError'
      || normalizedError.includes('timed out')
      || normalizedError.includes('timeout')
      || (isAbort && durationMs !== undefined && durationMs >= timeoutMs - 100)
    const isNetworkError = !isTimeout && (error?.name === 'TypeError'
      || error?.name === 'FetchError'
      || normalizedError.includes('failed to fetch')
      || normalizedError.includes('network error')
      || normalizedError.includes('fetch failed')
      || normalizedError.includes('error sending request')
      || normalizedError.includes('connection refused')
      || normalizedError.includes('dns'))

    if (isTimeout)
      errMessage = `Request exceeded the ${timeoutMs} ms client timeout`
    else if (isNetworkError)
      errMessage = i18n.global.t('errors.network')

    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine
    console.error('[API] Network request failed', {
      method: options.method || 'GET',
      url: getDiagnosticUrl(failedRequest, options.baseURL),
      error: errMessage,
    })

    if (!options?.silentErrors && !isTimeout && !isAbort && !isOffline && !isNetworkError)
      providers.onError(errMessage)

    const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : undefined
    const finalError = Object.assign(new Error(errMessage), status ? { status } : {})

    if (status === 401 || status === 403)
      providers.onUnauthorized()

    function setRequestErrorName() {
      if (isTimeout)
        finalError.name = 'TimeoutError'
      else if (isAbort)
        finalError.name = 'AbortError'
      else if (isNetworkError)
        finalError.name = 'FetchError'
    }

    setRequestErrorName()

    throw finalError
  },
}, {
  // Используем нативный fetch плагина HTTP для Tauri, если находимся в окружении десктопного/мобильного приложения
  fetch: fetchWithSession as typeof globalThis.fetch,
})
