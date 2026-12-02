import dns from 'node:dns/promises'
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

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.replace(/^\[|\]$/g, '').toLowerCase()
  const ipVersion = net.isIP(ip)

  if (ipVersion === 4)
    return isPrivateIpv4(ip)

  if (ipVersion === 6) {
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
    if (
      ip.startsWith('fc')
      || ip.startsWith('fd')
      || ip.startsWith('fe8')
      || ip.startsWith('fe9')
      || ip.startsWith('fea')
      || ip.startsWith('feb')
      || ip.startsWith('fec')
      || ip.startsWith('ff')
    ) {
      return true
    }

    return false
  }

  return true
}

export async function assertSafeOutboundUrl(rawUrl: string, options: { label?: string, requireHttpsInProd?: boolean } = {}): Promise<URL> {
  const label = options.label || 'Outbound URL'
  const requireHttpsInProd = options.requireHttpsInProd ?? true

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

  if (ALLOW_PRIVATE_OUTBOUND_URLS) {
    return parsed
  }

  if (requireHttpsInProd && NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} must use https in production`)
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()

  if (
    !hostname
    || BLOCKED_HOSTNAMES.has(hostname)
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.local')
    || hostname.endsWith('.internal')
  ) {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} points to a disallowed host`)
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} points to a private or reserved IP address`)
    }

    return parsed
  }

  let addresses: { address: string }[]

  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true })
  }
  catch {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} hostname could not be resolved`)
  }

  if (!addresses.length || addresses.some(entry => isPrivateOrReservedIp(entry.address))) {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `${label} resolves to a disallowed private IP address`)
  }

  return parsed
}
