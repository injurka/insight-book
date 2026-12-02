import { AuthSessionSchema } from '@injurka/insight-book-contracts'

const LEGACY_STORAGE_KEYS = ['admin_token', 'admin_user'] as const
const DEFAULT_TOKEN_TTL_MS = 15 * 60 * 1000
const REFRESH_SKEW_MS = 30 * 1000

let accessToken: string | null = null
let expiresAt = 0
let refreshPromise: Promise<boolean> | null = null

export function purgeLegacyAdminStorage(): void {
  try {
    if (typeof localStorage === 'undefined')
      return

    for (const key of LEGACY_STORAGE_KEYS)
      localStorage.removeItem(key)
  }
  catch {
    // ignore storage access errors
  }
}

export function getAdminAccessToken(): string | null {
  return accessToken
}

export function isAdminTokenExpiringSoon(skewMs = REFRESH_SKEW_MS): boolean {
  if (!accessToken || expiresAt <= 0)
    return false

  return Date.now() >= expiresAt - skewMs
}

export function setAdminSession(token: string, expiresInSeconds?: number): void {
  accessToken = token
  expiresAt = Date.now() + (
    typeof expiresInSeconds === 'number' && Number.isFinite(expiresInSeconds) && expiresInSeconds > 0
      ? expiresInSeconds * 1000
      : DEFAULT_TOKEN_TTL_MS
  )
  purgeLegacyAdminStorage()
}

export function clearAdminSession(): void {
  accessToken = null
  expiresAt = 0
  purgeLegacyAdminStorage()
}

export async function refreshAdminSession(baseUrl: string, fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args)): Promise<boolean> {
  if (refreshPromise)
    return refreshPromise

  refreshPromise = (async () => {
    try {
      const normalizedBase = baseUrl.replace(/\/$/, '')
      const response = await fetchImpl(`${normalizedBase}/api/auth/session/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        cache: 'no-store',
      })

      if (response.status === 401 || response.status === 403) {
        clearAdminSession()

        return false
      }

      if (!response.ok)
        return false

      const data: unknown = await response.json().catch(() => null)
      const parsed = AuthSessionSchema.safeParse(data)

      if (!parsed.success) {
        clearAdminSession()

        return false
      }

      setAdminSession(parsed.data.accessToken, parsed.data.expiresIn)

      return true
    }
    catch {
      return false
    }
    finally {
      refreshPromise = null
    }
  })()

  return refreshPromise
}

export async function logoutAdminSession(baseUrl: string, fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args)): Promise<void> {
  clearAdminSession()

  try {
    const normalizedBase = baseUrl.replace(/\/$/, '')
    await fetchImpl(`${normalizedBase}/api/auth/session/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      cache: 'no-store',
    })
  }
  catch {
    // ignore network errors on logout; RAM state is already cleared
  }
}

export function expireAdminTokenForTests(): void {
  expiresAt = Date.now() - 1000
}

export function resetAdminSessionStateForTests(): void {
  accessToken = null
  expiresAt = 0
  refreshPromise = null
  purgeLegacyAdminStorage()
}
