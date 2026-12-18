import type { LookupOneOptions } from 'node:dns'
import type { IncomingMessage } from 'node:http'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { ALLOW_PRIVATE_OUTBOUND_URLS, NODE_ENV } from '../config'
import { ERROR_CODES } from '../constants/error-codes'
import { AppError } from './errors'

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  '0.0.0.0',
  '::',
  '::1',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
])

const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024

export interface ResolvedOutboundTarget {
  url: URL
  hostname: string
  address: string
  family: 4 | 6
  pinned: boolean
}

export interface SafeOutboundUrlOptions {
  label?: string
  requireHttpsInProd?: boolean
}

export interface PinnedFetchInit extends SafeOutboundUrlOptions {
  method?: string
  headers?: Record<string, string>
  body?: string | Uint8Array
  signal?: AbortSignal
  disallowRedirects?: boolean
  maxResponseBytes?: number
  /** Internal override for unit tests that need to verify pinned-IP transport against a local test server. */
  targetOverride?: ResolvedOutboundTarget
}

type PinnedLookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | Array<{ address: string, family: number }>,
  family?: number,
) => void

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(n => Number.parseInt(n, 10))

  if (parts.length !== 4 || parts.some(n => Number.isNaN(n) || n < 0 || n > 255))
    return true

  const [a, b] = parts

  // 0.0.0.0/8 (this network), 10.0.0.0/8 (RFC1918), 127.0.0.0/8 (loopback)
  if (a === 0 || a === 10 || a === 127)
    return true

  // 100.64.0.0/10 (CGNAT)
  if (a === 100 && b >= 64 && b <= 127)
    return true

  // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 169 && b === 254)
    return true

  // 172.16.0.0/12 (RFC1918)
  if (a === 172 && b >= 16 && b <= 31)
    return true

  // 192.0.0.0/24, 192.0.2.0/24, 192.168.0.0/16
  if (a === 192 && (b === 168 || (b === 0 && (parts[2] === 0 || parts[2] === 2))))
    return true

  // 198.18.0.0/15 (benchmarking), 224.0.0.0/4 (multicast), 240.0.0.0/4 (reserved)
  if ((a === 198 && (b === 18 || b === 19)) || a >= 224)
    return true

  return false
}

function isPrivateIpv6(ip: string): boolean {
  if (ip === '::' || ip === '::1')
    return true

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length)

    if (net.isIPv4(mapped))
      return isPrivateIpv4(mapped)

    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)

    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1], 16)
      const lo = Number.parseInt(hexMatch[2], 16)

      return isPrivateIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`)
    }

    return true
  }

  // fc00::/7 (unique local), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8 (multicast)
  return (
    ip.startsWith('fc')
    || ip.startsWith('fd')
    || ip.startsWith('fe8')
    || ip.startsWith('fe9')
    || ip.startsWith('fea')
    || ip.startsWith('feb')
    || ip.startsWith('fec')
    || ip.startsWith('ff')
  )
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.replace(/^\[|\]$/g, '').toLowerCase()
  const ipVersion = net.isIP(ip)

  if (ipVersion === 4)
    return isPrivateIpv4(ip)

  if (ipVersion === 6)
    return isPrivateIpv6(ip)

  return true
}

function isDisallowedHostname(hostname: string): boolean {
  return (
    !hostname
    || BLOCKED_HOSTNAMES.has(hostname)
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.local')
    || hostname.endsWith('.internal')
  )
}

function parseOutboundUrl(rawUrl: string, label: string): URL {
  let parsed: URL

  try {
    parsed = new URL(rawUrl)
  }
  catch {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} is not a valid URL`)
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} must use http or https protocol`)
  }

  if (parsed.username || parsed.password) {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} must not contain credentials`)
  }

  return parsed
}

export async function resolveSafeOutboundUrl(rawUrl: string, options: SafeOutboundUrlOptions = {}): Promise<ResolvedOutboundTarget> {
  const label = options.label || 'Outbound URL'
  const requireHttpsInProd = options.requireHttpsInProd ?? true
  const parsed = parseOutboundUrl(rawUrl, label)
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()

  if (ALLOW_PRIVATE_OUTBOUND_URLS) {
    const ipVersion = net.isIP(hostname)

    return {
      url: parsed,
      hostname,
      address: hostname,
      family: ipVersion === 6 ? 6 : 4,
      pinned: false,
    }
  }

  if (requireHttpsInProd && NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} must use https in production`)
  }

  if (isDisallowedHostname(hostname)) {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} points to a disallowed host`)
  }

  const ipVersion = net.isIP(hostname)

  if (ipVersion) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} points to a private or reserved IP address`)
    }

    return {
      url: parsed,
      hostname,
      address: hostname,
      family: ipVersion as 4 | 6,
      pinned: true,
    }
  }

  let addresses: Array<{ address: string, family: number }>

  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true })
  }
  catch {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} hostname could not be resolved`)
  }

  if (!addresses.length || addresses.some(entry => isPrivateOrReservedIp(entry.address))) {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} resolves to a disallowed private IP address`)
  }

  const primary = addresses[0]

  return {
    url: parsed,
    hostname,
    address: primary.address,
    family: primary.family === 6 ? 6 : 4,
    pinned: true,
  }
}

export async function assertSafeOutboundUrl(rawUrl: string, options: SafeOutboundUrlOptions = {}): Promise<URL> {
  const resolved = await resolveSafeOutboundUrl(rawUrl, options)

  return resolved.url
}

export function createPinnedLookup(target: ResolvedOutboundTarget) {
  return (_hostname: string, optionsOrCallback: LookupOneOptions | { all?: boolean } | PinnedLookupCallback, maybeCallback?: PinnedLookupCallback) => {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback
    const wantsAll = typeof optionsOrCallback === 'object' && optionsOrCallback !== null && 'all' in optionsOrCallback && Boolean(optionsOrCallback.all)

    if (!callback)
      return

    if (wantsAll) {
      callback(null, [{ address: target.address, family: target.family }])

      return
    }

    callback(null, target.address, target.family)
  }
}

export function createPinnedHttpsAgent(target: ResolvedOutboundTarget): https.Agent {
  return new https.Agent({
    keepAlive: false,
    lookup: createPinnedLookup(target) as unknown as https.AgentOptions['lookup'],
    servername: net.isIP(target.hostname) ? undefined : target.hostname,
  })
}

export function createPinnedHttpAgent(target: ResolvedOutboundTarget): http.Agent {
  return new http.Agent({
    keepAlive: false,
    lookup: createPinnedLookup(target) as unknown as http.AgentOptions['lookup'],
  })
}

function buildResponseHeaders(rawHeaders: IncomingMessage['headers']): Headers {
  const headers = new Headers()

  for (const [key, value] of Object.entries(rawHeaders)) {
    if (Array.isArray(value)) {
      for (const item of value)
        headers.append(key, item)
    }
    else if (value !== undefined) {
      headers.set(key, value)
    }
  }

  return headers
}

function createRequestError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error)
    return signal.reason

  const err = new Error('The operation was aborted')
  err.name = 'AbortError'

  return err
}

function sendPinnedNodeRequest(target: ResolvedOutboundTarget, init: PinnedFetchInit): Promise<Response> {
  const isHttps = target.url.protocol === 'https:'
  const agent = isHttps ? createPinnedHttpsAgent(target) : createPinnedHttpAgent(target)
  const disallowRedirects = init.disallowRedirects ?? true
  const maxBytes = init.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
  const bodyBuffer = init.body === undefined
    ? undefined
    : typeof init.body === 'string'
      ? Buffer.from(init.body, 'utf8')
      : Buffer.from(init.body)

  return new Promise<Response>((resolve, reject) => {
    let settled = false

    const cleanup = () => {
      agent.destroy()
    }

    const finishError = (err: Error) => {
      if (settled)
        return

      settled = true
      cleanup()
      reject(err)
    }

    if (init.signal?.aborted) {
      finishError(createRequestError(init.signal))

      return
    }

    const requestHeaders: Record<string, string> = {
      Host: target.url.host,
      ...(init.headers || {}),
    }

    if (bodyBuffer && !Object.keys(requestHeaders).some(k => k.toLowerCase() === 'content-length')) {
      requestHeaders['Content-Length'] = String(bodyBuffer.byteLength)
    }

    const reqOptions: http.RequestOptions = {
      protocol: target.url.protocol,
      hostname: target.hostname,
      port: target.url.port || (isHttps ? 443 : 80),
      path: `${target.url.pathname}${target.url.search}`,
      method: init.method || 'GET',
      headers: requestHeaders,
      agent,
    }

    const transport = isHttps ? https : http
    const req = transport.request(reqOptions, (res) => {
      const status = res.statusCode ?? 0

      if (disallowRedirects && status >= 300 && status < 400) {
        res.resume()
        finishError(new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${init.label || 'Outbound URL'} redirects are not allowed`))

        return
      }

      const chunks: Buffer[] = []
      let receivedBytes = 0

      res.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        receivedBytes += buf.byteLength

        if (receivedBytes > maxBytes) {
          res.destroy()
          finishError(new AppError(502, ERROR_CODES.SYSTEM.INTERNAL_SERVER_ERROR, `${init.label || 'Outbound URL'} response exceeded maximum allowed size`))

          return
        }

        chunks.push(buf)
      })

      res.on('error', err => finishError(err))

      res.on('end', () => {
        if (settled)
          return

        settled = true
        cleanup()
        const responseBody = Buffer.concat(chunks)
        resolve(new Response(responseBody, {
          status,
          statusText: res.statusMessage || '',
          headers: buildResponseHeaders(res.headers),
        }))
      })
    })

    const onAbort = () => {
      req.destroy()
      finishError(createRequestError(init.signal))
    }

    init.signal?.addEventListener('abort', onAbort, { once: true })
    req.on('close', () => init.signal?.removeEventListener('abort', onAbort))
    req.on('error', err => finishError(err))

    if (bodyBuffer)
      req.write(bodyBuffer)

    req.end()
  })
}

/**
 * Outbound HTTP client pinned to the DNS-validated IP address to prevent DNS rebinding (TOCTOU SSRF).
 */
export async function pinnedFetch(rawUrl: string, init: PinnedFetchInit = {}): Promise<Response> {
  const target = init.targetOverride ?? await resolveSafeOutboundUrl(rawUrl, {
    label: init.label,
    requireHttpsInProd: init.requireHttpsInProd,
  })

  if (!target.pinned) {
    return fetch(target.url.toString(), {
      method: init.method || 'GET',
      headers: init.headers,
      body: init.body instanceof Uint8Array ? new Uint8Array(init.body) : init.body,
      signal: init.signal,
      redirect: (init.disallowRedirects ?? true) ? 'error' : 'follow',
    })
  }

  return sendPinnedNodeRequest(target, init)
}
