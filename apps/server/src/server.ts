import { corsHeadersFor, MAX_REQUEST_BODY_SIZE, PORT } from './config'
import { getRequestUserId } from './utils/auth'
import { withCors } from './utils/cors'
import { logger } from './utils/logger'
import { decrementInFlight, incrementInFlight, recordHttpMetric } from './utils/metrics'
import { setRequestRemoteIp } from './utils/rate-limit'
import { resolveRequestId } from './utils/request-context'
import { captureServerException } from './utils/telemetry'

interface ElysiaApp {
  handle: (req: Request) => Promise<Response>
}

interface BunServerHandle {
  readonly url: URL
  stop: (closeActiveConnections?: boolean) => Promise<void> | void
}

let activeServer: BunServerHandle | null = null

const IDLE_TIMEOUT = 255
const DEFAULT_HTTP_SLOW_REQUEST_MS = 500
const configuredHttpSlowRequestMs = Number.parseInt(process.env.HTTP_SLOW_REQUEST_MS || '', 10)
const HTTP_SLOW_REQUEST_MS = configuredHttpSlowRequestMs >= 0
  ? configuredHttpSlowRequestMs
  : DEFAULT_HTTP_SLOW_REQUEST_MS
const LOG_ALL_HTTP_REQUESTS = process.env.HTTP_ACCESS_LOG === 'all'

function getOrigin(req: Request): string | null {
  return req.headers.get('Origin') || req.headers.get('origin')
}

function getRequestHeaders(req: Request): string | null {
  return (
    req.headers.get('access-control-request-headers')
    || req.headers.get('Access-Control-Request-Headers')
  )
}

function handlePreflight(origin: string | null, requestHeaders: string | null): Response {
  return new Response(null, {
    status: 204,
    headers: corsHeadersFor(origin, requestHeaders),
  })
}

function applyResponseHeaders(res: Response, requestId: string): Response {
  const headers = new Headers(res.headers)
  headers.set('X-Request-Id', requestId)

  if (!headers.has('X-Content-Type-Options'))
    headers.set('X-Content-Type-Options', 'nosniff')

  if (!headers.has('Referrer-Policy'))
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')

  if (!headers.has('X-Frame-Options'))
    headers.set('X-Frame-Options', 'DENY')

  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

function createFetchHandler(app: ElysiaApp) {
  return (req: Request, server?: { requestIP?: (request: Request) => { address: string } | null }): Response | Promise<Response> => {
    const remoteIp = server?.requestIP?.(req)?.address
    setRequestRemoteIp(req, remoteIp)

    const origin = getOrigin(req)
    const requestHeaders = getRequestHeaders(req)

    if (req.method === 'OPTIONS')
      return handlePreflight(origin, requestHeaders)

    const requestId = resolveRequestId(req)
    const startTime = performance.now()
    incrementInFlight()

    return app.handle(req).then((res) => {
      const url = new URL(req.url).pathname
      const durationMs = performance.now() - startTime
      recordHttpMetric(
        req.method,
        url,
        res.status,
        durationMs,
      )

      if (!url.startsWith('/health') && url !== '/metrics') {
        const fields = {
          requestId,
          userId: getRequestUserId(req),
          method: req.method,
          path: url,
          status: res.status,
          duration_ms: Number(durationMs.toFixed(1)),
        }
        const shouldLog = LOG_ALL_HTTP_REQUESTS || res.status >= 400 || durationMs >= HTTP_SLOW_REQUEST_MS

        if (shouldLog) {
          if (res.status >= 500)
            logger.error(fields, '[HTTP]')
          else if (res.status >= 400)
            logger.warn(fields, '[HTTP]')
          else
            logger.info(fields, '[HTTP]')
        }
        else {
          logger.debug(fields, '[HTTP]')
        }
      }

      return applyResponseHeaders(withCors(res, origin, requestHeaders), requestId)
    }).finally(() => {
      decrementInFlight()
    })
  }
}

function createErrorHandler() {
  return (err: unknown): Response => {
    logger.error({ err }, '[Server Error]')
    captureServerException(err)

    return new Response('Internal Server Error', {
      status: 500,
      headers: {
        ...corsHeadersFor(null),
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }
}

export function createServer(app: ElysiaApp, { port = PORT, hostname }: { port?: number, hostname?: string } = {}): BunServerHandle {
  const server = Bun.serve({
    port,
    hostname,
    idleTimeout: IDLE_TIMEOUT,
    maxRequestBodySize: MAX_REQUEST_BODY_SIZE,
    fetch: createFetchHandler(app),
    error: createErrorHandler(),
  })

  activeServer = server
  logger.info(`✅ Server running on port ${server.port}`)

  return server
}

export async function stopServer(): Promise<void> {
  if (!activeServer)
    return

  const server = activeServer
  activeServer = null

  try {
    await server.stop(false)
  }
  catch (err) {
    logger.warn({ err }, '⚠️ Error while draining HTTP server')
  }
}
