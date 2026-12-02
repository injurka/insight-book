import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acceptAuthSession,
  authSessionIdentity,
  AuthSessionManager,
  clearAuthSession,
  expireMemorySessionForTests,
  getAccessToken,
  hasAuthSessionHint,
} from './auth-session.service'
import { configureNativeKeyring } from './native-keyring.service'

const base = 'https://api.example.test'
const pair = { accessToken: 'access-1', refreshToken: 'refresh-token-00000000001', expiresIn: 900 }
const webPair = { accessToken: 'access-1', expiresIn: 900 }
const next = { accessToken: 'access-2', refreshToken: 'refresh-token-00000000002', expiresIn: 900 }
const webNext = { accessToken: 'access-2', expiresIn: 900 }
const reply = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
const getToken = () => getAccessToken()

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })

  return { promise, resolve }
}

function assertNoTokensInLocalStorage() {
  expect(localStorage.getItem('insight_token')).toBeNull()
  expect(localStorage.getItem('insight_session')).toBeNull()
}

describe('renewable client sessions (RAM accessToken + HttpOnly cookie / Native Keyring)', () => {
  beforeEach(() => {
    clearAuthSession({ broadcast: false })
    localStorage.clear()
    configureNativeKeyring(null)
  })

  afterEach(() => {
    configureNativeKeyring(null)
    clearAuthSession({ broadcast: false })
  })

  it('refreshes once via HttpOnly cookie before concurrent requests, keeps identity, and never touches localStorage tokens', async () => {
    acceptAuthSession(webPair)
    assertNoTokensInLocalStorage()
    expireMemorySessionForTests()
    const identity = authSessionIdentity()
    const rotation = deferred<Response>()
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/refresh')) {
        expect(init?.credentials).toBe('include')
        expect(init?.body).toBe('{}')

        return rotation.promise
      }

      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer access-2')

      return reply({ success: true })
    })
    const fetch = new AuthSessionManager(transport, base, { native: false }).wrap(getToken)
    const requests = Promise.all([fetch(`${base}/api/books`), fetch(`${base}/api/dictionary`), fetch(`${base}/api/auth/me`)])
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1))
    rotation.resolve(reply(webNext))
    await requests
    expect(transport.mock.calls.filter(([url]) => String(url).endsWith('/refresh'))).toHaveLength(1)
    expect(authSessionIdentity()).toBe(identity)
    expect(getToken()).toBe(webNext.accessToken)
    assertNoTokensInLocalStorage()
  })

  it('replays a rejected POST once with its original body after a 401', async () => {
    acceptAuthSession(webPair)
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/refresh'))
        return reply(webNext)

      expect(init?.body).toBe('{"grade":3}')

      return reply({}, new Headers(init?.headers).get('Authorization') === 'Bearer access-1' ? 401 : 200)
    })
    const fetch = new AuthSessionManager(transport, base, { native: false }).wrap(getToken)
    expect((await fetch(`${base}/api/dictionary/review`, { method: 'POST', body: '{"grade":3}' })).status).toBe(200)
    expect(transport).toHaveBeenCalledTimes(3)
    assertNoTokensInLocalStorage()
  })

  it('does not loop when the renewed token is also rejected', async () => {
    acceptAuthSession(webPair)
    const transport = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/refresh') ? reply(webNext) : reply({}, 401))
    expect((await new AuthSessionManager(transport, base, { native: false }).wrap(getToken)(`${base}/api/books`)).status).toBe(401)
    expect(transport).toHaveBeenCalledTimes(3)
  })

  it('keeps tokens on temporary failures and never replays a network-failed write', async () => {
    acceptAuthSession(webPair)
    expireMemorySessionForTests()
    const transport = vi.fn(async () => reply({}, 503))
    const manager = new AuthSessionManager(transport, base, { native: false })
    await expect(manager.wrap(getToken)(`${base}/api/books`)).rejects.toMatchObject({ status: 503 })
    expect(getToken()).toBe(webPair.accessToken)
    clearAuthSession({ broadcast: false })
    transport.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(manager.wrap(getToken)(`${base}/api/dictionary/review`, { method: 'POST', body: '{}' })).rejects.toThrow('Failed to fetch')
    expect(transport).toHaveBeenCalledTimes(2)
  })

  it('clears RAM session and auth hint when refresh is rejected with 401', async () => {
    acceptAuthSession(webPair)
    expect(hasAuthSessionHint()).toBe(true)
    expireMemorySessionForTests()
    await expect(new AuthSessionManager(async () => reply({}, 401), base, { native: false }).ensure()).rejects.toMatchObject({ status: 401 })
    expect(getToken()).toBeNull()
    expect(hasAuthSessionHint()).toBe(false)
    assertNoTokensInLocalStorage()
  })

  it('does not restore a session after logout during rotation', async () => {
    acceptAuthSession(webPair)
    expireMemorySessionForTests()
    const rotation = deferred<Response>()
    const transport = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/refresh') ? rotation.promise : reply({ success: true }))
    const manager = new AuthSessionManager(transport, base, { native: false })
    const pending = manager.ensure()
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1))
    await manager.logout()
    rotation.resolve(reply(webNext))
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(getToken()).toBeNull()
    expect(transport.mock.calls.filter(([url]) => String(url).endsWith('/logout'))).toHaveLength(2)
  })

  it('does not overwrite a new login with an old refresh response', async () => {
    acceptAuthSession(webPair)
    expireMemorySessionForTests()
    const rotation = deferred<Response>()
    const transport = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/refresh') ? rotation.promise : reply({ success: true }))
    const manager = new AuthSessionManager(transport, base, { native: false })
    const pending = manager.ensure()
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1))
    acceptAuthSession({ ...webNext, accessToken: 'different-account' })
    rotation.resolve(reply(webNext))
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(getToken()).toBe('different-account')
  })

  it('upgrades a valid legacy token without changing the session identity', async () => {
    acceptAuthSession({ token: 'legacy' })
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${base}/api/auth/session/upgrade`)
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer legacy')

      return reply(webPair)
    })
    await new AuthSessionManager(transport, base, { native: false }).ensure()
    expect(authSessionIdentity()).toBe('legacy')
    expect(getToken()).toBe(webPair.accessToken)
    assertNoTokensInLocalStorage()
  })

  it('supports old deployments without repeating unsupported upgrades', async () => {
    acceptAuthSession({ token: 'legacy' })
    const transport = vi.fn(async () => reply({}, 404))
    const manager = new AuthSessionManager(transport, base, { native: false })
    await manager.ensure()
    await manager.ensure()
    expect(transport).toHaveBeenCalledTimes(1)
    expect(getToken()).toBe('legacy')
  })

  it('serializes separate managers with the browser lock', async () => {
    let tail = Promise.resolve<unknown>(undefined)
    const requestLock = vi.fn((_name: string, run: () => Promise<unknown>) => {
      const result = tail.then(run)
      tail = result.catch(() => {})

      return result
    })
    vi.stubGlobal('navigator', { locks: { request: requestLock } })

    try {
      acceptAuthSession(webPair)
      expireMemorySessionForTests()
      const transport = vi.fn(async () => reply(webNext))
      await Promise.all([
        new AuthSessionManager(transport, base, { native: false }).ensure(),
        new AuthSessionManager(transport, base, { native: false }).ensure(),
      ])
      expect(transport).toHaveBeenCalledTimes(1)
      expect(requestLock).toHaveBeenCalledTimes(2)
    }
    finally { vi.unstubAllGlobals() }
  })

  it('restores web sessions silently via HttpOnly cookie on reload when auth hint exists', async () => {
    localStorage.setItem('insight_auth_active', '1')
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${base}/api/auth/session/refresh`)
      expect(init?.credentials).toBe('include')
      expect(init?.body).toBe('{}')

      return reply(webNext)
    })

    const restored = await new AuthSessionManager(transport, base, { native: false }).restoreSession()
    expect(restored).toBe(true)
    expect(getToken()).toBe(webNext.accessToken)
    assertNoTokensInLocalStorage()
  })

  it('performs one-time migration from legacy localStorage session and immediately purges localStorage', async () => {
    localStorage.setItem('insight_session', JSON.stringify({
      id: 'old',
      refreshToken: pair.refreshToken,
      expiresAt: Date.now() + 60_000,
    }))
    localStorage.setItem('insight_token', 'old-access')

    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${base}/api/auth/session/refresh`)
      expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: pair.refreshToken })

      return reply(webNext)
    })

    const restored = await new AuthSessionManager(transport, base, { native: false }).restoreSession()
    expect(restored).toBe(true)
    expect(getToken()).toBe(webNext.accessToken)
    assertNoTokensInLocalStorage()
  })

  it('uses OS Keyring and X-Auth-Transport: native in Tauri mode (store, rotate, restore, clear)', async () => {
    let keyringSecret: string | null = null
    const storeSpy = vi.fn(async (token: string) => {
      keyringSecret = token
    })
    const loadSpy = vi.fn(async () => keyringSecret)
    const clearSpy = vi.fn(async () => {
      keyringSecret = null
    })

    configureNativeKeyring({ store: storeSpy, load: loadSpy, clear: clearSpy })

    // 1. Store on login
    acceptAuthSession(pair, undefined, { native: true, broadcast: false })
    expect(storeSpy).toHaveBeenCalledWith(pair.refreshToken)
    expect(keyringSecret).toBe(pair.refreshToken)
    assertNoTokensInLocalStorage()

    // 2. Rotate via X-Auth-Transport: native
    expireMemorySessionForTests()
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      expect(headers.get('X-Auth-Transport')).toBe('native')

      if (String(input).endsWith('/refresh')) {
        expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: keyringSecret })

        return reply(next)
      }

      return reply({ success: true })
    })

    const manager = new AuthSessionManager(transport, base, { native: true })
    await manager.ensure()
    expect(getToken()).toBe(next.accessToken)
    expect(keyringSecret).toBe(next.refreshToken)
    assertNoTokensInLocalStorage()

    // 3. Simulate app restart (RAM cleared, keyring still holds rotated refreshToken)
    clearAuthSession({ broadcast: false, clearNative: false })
    expect(getToken()).toBeNull()
    const restored = await manager.restoreSession()
    expect(restored).toBe(true)
    expect(loadSpy).toHaveBeenCalled()
    expect(getToken()).toBe(next.accessToken)

    // 4. Logout revokes server session and clears native keyring
    await manager.logout()
    expect(clearSpy).toHaveBeenCalled()
    expect(keyringSecret).toBeNull()
    expect(getToken()).toBeNull()
  })
})
