import { AUTH_COOKIE_SAMESITE, isAllowedOrigin, NODE_ENV } from '../config'
import { ERROR_CODES } from '../constants/error-codes'
import { AppError } from './errors'

export const REFRESH_COOKIE_NAME = 'ib_refresh_token'
const REFRESH_COOKIE_MAX_AGE_SECONDS = 90 * 24 * 60 * 60

export interface SessionTokenPair {
  accessToken: string
  refreshToken: string
  expiresIn: number
}

export function isNativeAuthTransport(request: Request): boolean {
  return request.headers.get('X-Auth-Transport')?.trim().toLowerCase() === 'native'
}

export function isSecureCookieRequest(request: Request): boolean {
  if (NODE_ENV === 'production' || AUTH_COOKIE_SAMESITE === 'none') {
    return true
  }

  const forwardedProto = request.headers.get('X-Forwarded-Proto')?.split(',')[0]?.trim().toLowerCase()

  if (forwardedProto === 'https') {
    return true
  }

  try {
    return new URL(request.url).protocol === 'https:'
  }
  catch {
    return false
  }
}

function getRegistrableSite(hostname: string): string {
  const normalized = hostname.toLowerCase().replace(/\.$/, '')

  if (normalized === 'localhost' || /^[\d.]+$/.test(normalized) || normalized.includes(':'))
    return normalized

  const parts = normalized.split('.')

  return parts.length >= 2 ? parts.slice(-2).join('.') : normalized
}

function getRequestHost(request: Request): string | null {
  const forwardedHost = request.headers.get('X-Forwarded-Host')?.split(',')[0]?.trim()
  const rawHost = forwardedHost || request.headers.get('Host')?.trim()

  if (rawHost)
    return rawHost.replace(/:\d+$/, '')

  try {
    return new URL(request.url).hostname
  }
  catch {
    return null
  }
}

export function isCrossSiteRequest(request: Request): boolean {
  const fetchSite = request.headers.get('Sec-Fetch-Site')?.trim().toLowerCase()

  if (fetchSite === 'cross-site')
    return true

  if (fetchSite === 'same-origin' || fetchSite === 'same-site')
    return false

  const origin = request.headers.get('Origin') || request.headers.get('origin')

  if (!origin)
    return false

  try {
    const originHost = new URL(origin).hostname
    const requestHost = getRequestHost(request)

    return Boolean(requestHost && getRegistrableSite(originHost) !== getRegistrableSite(requestHost))
  }
  catch {
    return false
  }
}

function resolveSameSite(request: Request): 'Strict' | 'None' | 'Lax' {
  if (AUTH_COOKIE_SAMESITE === 'strict')
    return 'Strict'

  if (AUTH_COOKIE_SAMESITE === 'none')
    return 'None'

  if (AUTH_COOKIE_SAMESITE === 'lax')
    return 'Lax'

  return isCrossSiteRequest(request) && isSecureCookieRequest(request) ? 'None' : 'Lax'
}

export function getRefreshTokenFromCookie(request: Request): string | null {
  const cookieHeader = request.headers.get('Cookie') || request.headers.get('cookie')

  if (!cookieHeader) {
    return null
  }

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=')

    if (eqIndex <= 0)
      continue

    const key = part.slice(0, eqIndex).trim()

    if (key !== REFRESH_COOKIE_NAME)
      continue

    const rawValue = part.slice(eqIndex + 1).trim()

    if (!rawValue)
      return null

    try {
      return decodeURIComponent(rawValue)
    }
    catch {
      return null
    }
  }

  return null
}

export function buildRefreshCookieHeader(token: string, request: Request): string {
  const sameSite = resolveSameSite(request)
  const parts = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/api/auth',
    `Max-Age=${REFRESH_COOKIE_MAX_AGE_SECONDS}`,
    `SameSite=${sameSite}`,
  ]

  if (sameSite === 'None' || isSecureCookieRequest(request)) {
    parts.push('Secure')
  }

  if (sameSite === 'None') {
    parts.push('Partitioned')
  }

  return parts.join('; ')
}

export function buildClearRefreshCookieHeader(request: Request): string {
  const sameSite = resolveSameSite(request)
  const parts = [
    `${REFRESH_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/api/auth',
    'Max-Age=0',
    `SameSite=${sameSite}`,
  ]

  if (sameSite === 'None' || isSecureCookieRequest(request)) {
    parts.push('Secure')
  }

  if (sameSite === 'None') {
    parts.push('Partitioned')
  }

  return parts.join('; ')
}

export function setRefreshCookie(set: { headers: Record<string, string | number> }, token: string, request: Request): void {
  set.headers['Set-Cookie'] = buildRefreshCookieHeader(token, request)
}

export function clearRefreshCookie(set: { headers: Record<string, string | number> }, request: Request): void {
  set.headers['Set-Cookie'] = buildClearRefreshCookieHeader(request)
}

/**
 * CSRF defense-in-depth for cookie-bearing auth mutations (/refresh, /logout, /upgrade).
 * Rejects requests carrying an untrusted browser Origin or Referer header.
 */
export function assertTrustedCookieOrigin(request: Request): void {
  const origin = request.headers.get('Origin') || request.headers.get('origin')

  if (origin) {
    if (!isAllowedOrigin(origin)) {
      throw new AppError(403, ERROR_CODES.AUTH.FORBIDDEN, 'Untrusted origin')
    }

    return
  }

  const referer = request.headers.get('Referer') || request.headers.get('referer')

  if (referer) {
    let refererOrigin: string | null = null

    try {
      refererOrigin = new URL(referer).origin
    }
    catch {
      throw new AppError(403, ERROR_CODES.AUTH.FORBIDDEN, 'Untrusted origin')
    }

    if (!isAllowedOrigin(refererOrigin)) {
      throw new AppError(403, ERROR_CODES.AUTH.FORBIDDEN, 'Untrusted origin')
    }
  }
}

export function formatSessionResponse(pair: SessionTokenPair, request: Request, set: { headers: Record<string, string | number> }): { accessToken: string, expiresIn: number, refreshToken?: string } {
  if (isNativeAuthTransport(request)) {
    return pair
  }

  setRefreshCookie(set, pair.refreshToken, request)

  return {
    accessToken: pair.accessToken,
    expiresIn: pair.expiresIn,
  }
}
