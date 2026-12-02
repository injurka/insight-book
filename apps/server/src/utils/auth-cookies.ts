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

function sameSiteAttribute(): string {
  if (AUTH_COOKIE_SAMESITE === 'strict')
    return 'Strict'

  if (AUTH_COOKIE_SAMESITE === 'none')
    return 'None'

  return 'Lax'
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
  const parts = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/api/auth',
    `Max-Age=${REFRESH_COOKIE_MAX_AGE_SECONDS}`,
    `SameSite=${sameSiteAttribute()}`,
  ]

  if (isSecureCookieRequest(request)) {
    parts.push('Secure')
  }

  return parts.join('; ')
}

export function buildClearRefreshCookieHeader(request: Request): string {
  const parts = [
    `${REFRESH_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/api/auth',
    'Max-Age=0',
    `SameSite=${sameSiteAttribute()}`,
  ]

  if (isSecureCookieRequest(request)) {
    parts.push('Secure')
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
