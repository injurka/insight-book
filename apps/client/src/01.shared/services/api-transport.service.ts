import type { UploadProgress } from '~/01.shared/types/models'
import { fetch as tauriFetch } from '@tauri-apps/plugin-http'
import { isTauri } from '~/01.shared/lib/env'

type FetchTransport = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

interface FetchOptionsWithUploadProgress extends RequestInit {
  onUploadProgress?: (progress: UploadProgress) => void
  timeout?: number
}

interface BoundRequestSignal {
  signal: AbortSignal | undefined
  isTimedOut: () => boolean
  cleanup: () => void
}

function createTimeoutError(): Error {
  const error = new Error('[TimeoutError]: The operation was aborted due to timeout')
  error.name = 'TimeoutError'

  return error
}

/**
 * Combines an optional caller AbortSignal with a request timeout so passing a
 * cancellation signal (for example from Pinia Colada or an AbortController)
 * never disables the client timeout guard.
 */
function bindRequestSignal(userSignal: AbortSignal | null | undefined, timeout: number | undefined): BoundRequestSignal {
  if (!timeout || timeout <= 0 || !Number.isFinite(timeout)) {
    return {
      signal: userSignal ?? undefined,
      isTimedOut: () => false,
      cleanup: () => undefined,
    }
  }

  const controller = new AbortController()
  let timedOut = false

  const abortFromUser = () => {
    controller.abort(userSignal?.reason)
  }

  if (userSignal?.aborted) {
    abortFromUser()

    return {
      signal: controller.signal,
      isTimedOut: () => false,
      cleanup: () => undefined,
    }
  }

  userSignal?.addEventListener('abort', abortFromUser, { once: true })

  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(createTimeoutError())
  }, timeout)

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer)
      userSignal?.removeEventListener('abort', abortFromUser)
    },
  }
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (init?.method || (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')).toUpperCase()
}

function createRequestHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
  const headers = new Headers(typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined)

  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => headers.set(key, value))
  }

  return headers
}

function createXhrResponse(xhr: XMLHttpRequest): Response {
  const headers = new Headers()
  const rawHeaders = xhr.getAllResponseHeaders()

  for (const line of rawHeaders.trim().split(/[\r\n]+/)) {
    const separator = line.indexOf(':')

    if (separator > 0)
      headers.append(line.slice(0, separator).trim(), line.slice(separator + 1).trim())
  }

  return new Response(xhr.responseText, {
    status: xhr.status,
    statusText: xhr.statusText,
    headers,
  })
}

function xhrFetch(
  input: RequestInfo | URL,
  init: RequestInit,
  timeout: number | undefined,
  onUploadProgress: (progress: UploadProgress) => void,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const signal = init.signal
    let settled = false
    let abortFromSignal = () => undefined

    const cleanup = () => signal?.removeEventListener('abort', abortFromSignal)
    const fail = (error: unknown) => {
      if (settled)
        return

      settled = true
      cleanup()
      reject(error)
    }

    abortFromSignal = () => {
      const reason = signal?.reason
      fail(reason instanceof Error ? reason : new DOMException('The request was aborted', 'AbortError'))
      xhr.abort()
    }

    if (signal?.aborted) {
      abortFromSignal()

      return
    }

    xhr.open(requestMethod(input, init), input instanceof Request ? input.url : String(input))
    xhr.responseType = 'text'

    if (init.credentials === 'include')
      xhr.withCredentials = true

    if (timeout)
      xhr.timeout = timeout

    const headers = createRequestHeaders(input, init)
    headers.forEach((value, key) => xhr.setRequestHeader(key, value))

    signal?.addEventListener('abort', abortFromSignal, { once: true })
    xhr.upload.addEventListener('progress', (event) => {
      onUploadProgress({ loaded: event.loaded, total: event.lengthComputable ? event.total : 0 })
    })
    xhr.addEventListener('load', () => {
      if (settled)
        return

      if (xhr.status === 0) {
        fail(new TypeError('Failed to fetch'))

        return
      }

      settled = true
      cleanup()
      resolve(createXhrResponse(xhr))
    }, { once: true })
    xhr.addEventListener('error', () => fail(new TypeError('Failed to fetch')), { once: true })
    xhr.addEventListener('timeout', () => fail(new DOMException('The request timed out', 'TimeoutError')), { once: true })
    xhr.addEventListener('abort', () => fail(new DOMException('The request was aborted', 'AbortError')), { once: true })

    xhr.send(init.body as XMLHttpRequestBodyInit | Document | null)
  })
}

function executeTransport(
  input: RequestInfo | URL,
  requestInit: RequestInit,
  tauriTransport: FetchTransport | null,
  timeout: number | undefined,
  onUploadProgress?: (progress: UploadProgress) => void,
): Promise<Response> {
  if (tauriTransport)
    return tauriTransport(input, requestInit)

  if (onUploadProgress) {
    return xhrFetch(
      input,
      requestInit,
      timeout,
      onUploadProgress,
    )
  }

  return globalThis.fetch(input, requestInit)
}

function normalizeTransportError(error: unknown, isTimedOut: boolean): unknown {
  if (isTimedOut && !(error instanceof Error && error.name === 'TimeoutError'))
    return createTimeoutError()

  return error
}

function resolveBoundSignal(
  tauriTransport: FetchTransport | null,
  onUploadProgress: ((progress: UploadProgress) => void) | undefined,
  signal: AbortSignal | null | undefined,
  timeout: number | undefined,
): BoundRequestSignal {
  if (!tauriTransport && onUploadProgress)
    return { signal: signal ?? undefined, isTimedOut: () => false, cleanup: () => undefined }

  return bindRequestSignal(signal, timeout)
}

export function createApiFetch(): typeof globalThis.fetch {
  const tauriTransport: FetchTransport | null = isTauri
    ? (tauriFetch as unknown as FetchTransport)
    : null

  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const fetchOptions = init as FetchOptionsWithUploadProgress | undefined
    const { onUploadProgress, timeout, ...standardOptions } = fetchOptions || {}
    const headers = createRequestHeaders(input, init)

    const boundSignal = resolveBoundSignal(
      tauriTransport,
      onUploadProgress,
      standardOptions.signal,
      timeout,
    )
    const requestInit: RequestInit = boundSignal.signal
      ? { ...standardOptions, headers, signal: boundSignal.signal }
      : { ...standardOptions, headers }

    try {
      return await executeTransport(
        input,
        requestInit,
        tauriTransport,
        timeout,
        onUploadProgress,
      )
    }
    catch (error) {
      throw normalizeTransportError(error, boundSignal.isTimedOut())
    }
    finally {
      boundSignal.cleanup()
    }
  }) as typeof globalThis.fetch
}
