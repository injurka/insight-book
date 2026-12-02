// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, configureApi, request } from './api'
import {
  clearAdminSession,
  expireAdminTokenForTests,
  getAdminAccessToken,
  resetAdminSessionStateForTests,
  setAdminSession,
} from './auth-session'

function jsonReply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('admin RAM-only auth session & singleflight cookie refresh', () => {
  beforeEach(() => {
    resetAdminSessionStateForTests()

    if (typeof localStorage !== 'undefined')
      localStorage.clear()
  })

  afterEach(() => {
    resetAdminSessionStateForTests()
    vi.restoreAllMocks()
  })

  it('stores accessToken strictly in RAM and purges any legacy localStorage admin_token', () => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('admin_token', 'legacy-jwt')
      localStorage.setItem('admin_user', '{"id":1}')
    }

    setAdminSession('ram-admin-token', 900)

    expect(getAdminAccessToken()).toBe('ram-admin-token')

    if (typeof localStorage !== 'undefined') {
      expect(localStorage.getItem('admin_token')).toBeNull()
      expect(localStorage.getItem('admin_user')).toBeNull()
    }

    clearAdminSession()
    expect(getAdminAccessToken()).toBeNull()
  })

  it('performs singleflight cookie refresh on 401 and retries request once with fresh token', async () => {
    setAdminSession('expired-token', 900)
    const onUnauthorized = vi.fn()
    let refreshCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url.endsWith('/api/auth/session/refresh')) {
        refreshCalls++
        expect(init?.credentials).toBe('include')

        return jsonReply({ accessToken: 'fresh-admin-token', expiresIn: 900 })
      }

      const authHeader = new Headers(init?.headers).get('Authorization')

      if (authHeader === 'Bearer expired-token')
        return jsonReply({ error: 'Expired' }, 401)

      expect(authHeader).toBe('Bearer fresh-admin-token')

      return jsonReply({ totalUsers: 5, totalBooks: 10, pendingPlugins: 1, pendingBooks: 2 })
    })

    configureApi({
      getToken: () => getAdminAccessToken(),
      onUnauthorized,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    const stats = await api.admin.stats()
    expect(stats.totalUsers).toBe(5)
    expect(refreshCalls).toBe(1)
    expect(getAdminAccessToken()).toBe('fresh-admin-token')
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('breaks 401 loops: retries at most once and fires onUnauthorized only once when refresh fails', async () => {
    setAdminSession('bad-token', 900)
    const onUnauthorized = vi.fn()
    let refreshCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/auth/session/refresh')) {
        refreshCalls++

        return jsonReply({ error: 'Revoked' }, 401)
      }

      return jsonReply({ error: 'Unauthorized' }, 401)
    })

    configureApi({
      getToken: () => getAdminAccessToken(),
      onUnauthorized,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    await expect(request('/api/admin/stats')).rejects.toThrow('Unauthorized')
    await expect(request('/api/admin/users')).rejects.toThrow('Unauthorized')

    expect(refreshCalls).toBe(2)
    expect(getAdminAccessToken()).toBeNull()
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it('proactively refreshes expiring token and revokes cookie on logout', async () => {
    setAdminSession('almost-expired', 900)
    expireAdminTokenForTests()

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url.endsWith('/api/auth/session/refresh')) {
        expect(init?.credentials).toBe('include')

        return jsonReply({ accessToken: 'rotated-token', expiresIn: 900 })
      }

      if (url.endsWith('/api/auth/session/logout')) {
        expect(init?.credentials).toBe('include')

        return jsonReply({ success: true })
      }

      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer rotated-token')

      return jsonReply({ user: { id: 1, username: 'admin', role: 'admin' } })
    })

    configureApi({
      getToken: () => getAdminAccessToken(),
      onUnauthorized: vi.fn(),
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    const me = await api.auth.me()
    expect(me.user?.role).toBe('admin')
    expect(getAdminAccessToken()).toBe('rotated-token')

    await api.auth.logout()
    expect(getAdminAccessToken()).toBeNull()
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/api/auth/session/logout'))).toBe(true)
  })
})
