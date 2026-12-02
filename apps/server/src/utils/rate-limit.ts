import { TRUST_PROXY_HOPS, TRUSTED_PROXIES } from '../config'
import { ERROR_CODES } from '../constants/error-codes'
import { AppError } from './errors'
import { isPrivateOrReservedIp } from './outbound-url'

interface RateLimitStore {
  count: number
  resetAt: number
}

const requestRemoteIps = new WeakMap<Request, string>()

export function setRequestRemoteIp(req: Request, ip?: string | null): void {
  if (ip)
    requestRemoteIps.set(req, ip)
}

function isTrustedProxyIp(ip: string): boolean {
  if (TRUSTED_PROXIES.size > 0)
    return TRUSTED_PROXIES.has(ip)

  return isPrivateOrReservedIp(ip)
}

/**
 * Оптимизированный In-Memory Rate Limiter без утечек памяти (lazy evaluation)
 * @param maxRequests Максимальное количество запросов
 * @param windowMs Временное окно в миллисекундах
 */
export function createRateLimiter(maxRequests: number, windowMs: number) {
  const store = new Map<string, RateLimitStore>()

  const cleanupInterval = setInterval(() => {
    const now = Date.now()

    for (const [key, record] of store.entries()) {
      if (now > record.resetAt) {
        store.delete(key)
      }
    }
  }, windowMs * 2)

  if (cleanupInterval.unref) {
    cleanupInterval.unref()
  }

  return function checkLimit(key: string) {
    const now = Date.now()
    let record = store.get(key)

    if (!record || now > record.resetAt) {
      record = { count: 0, resetAt: now + windowMs }
      store.set(key, record)
    }

    record.count += 1

    if (record.count > maxRequests) {
      throw new AppError(429, ERROR_CODES.SYSTEM.RATE_LIMIT_EXCEEDED, 'Too many requests')
    }
  }
}

/**
 * Безопасно извлекает IP клиента: доверяет X-Forwarded-For/X-Real-Ip только если запрос
 * пришёл от доверенного прокси (или в unit-тестах без TCP-сокета), и берёт правый
 * (добавленный прокси) адрес вместо подделываемого левого.
 */
export function getClientIp(req: Request): string {
  const remoteIp = requestRemoteIps.get(req)
  const canTrustProxyHeaders = TRUST_PROXY_HOPS > 0 && (!remoteIp || isTrustedProxyIp(remoteIp))

  if (canTrustProxyHeaders) {
    const xff = req.headers.get('x-forwarded-for')

    if (xff) {
      const ips = xff.split(',').map(ip => ip.trim()).filter(Boolean)

      if (ips.length > 0) {
        const index = Math.max(0, ips.length - TRUST_PROXY_HOPS)

        return ips[index]
      }
    }

    const realIp = req.headers.get('x-real-ip')?.trim()

    if (realIp)
      return realIp
  }

  return remoteIp || 'unknown-ip'
}
