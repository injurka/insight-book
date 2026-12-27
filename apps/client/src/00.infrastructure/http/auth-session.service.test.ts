import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureNativeKeyring } from '~/00.infrastructure/platform/native-keyring.service'
import {
  acceptAuthSession,
  authSessionIdentity,
  AuthSessionManager,
  clearAuthSession,
  expireMemorySessionForTests,
  getAccessToken,
  hasAuthSessionHint,
} from './auth-session.service'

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

  it('waits for web session restore before sending a library request on reload', async () => {
    localStorage.setItem('insight_auth_active', '1')
    const refresh = deferred<Response>()
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/refresh'))
        return refresh.promise

      return reply({}, new Headers(init?.headers).get('Authorization') === 'Bearer access-2' ? 200 : 401)
    })
    const manager = new AuthSessionManager(transport, base, { native: false })
    const restoring = manager.restoreSession()
    const books = manager.wrap(getToken)(`${base}/api/books`)

    await vi.waitFor(() => expect(transport).toHaveBeenCalled())
    expect(transport.mock.calls.map(([url]) => url)).toEqual([`${base}/api/auth/session/refresh`])

    refresh.resolve(reply(webNext))
    await expect(restoring).resolves.toBe(true)
    await expect(books).resolves.toMatchObject({ status: 200 })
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
    await acceptAuthSession(pair, undefined, { native: true, broadcast: false })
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

  it('finishes native login only after the keyring confirms the write', async () => {
    const saved = deferred<void>()
    const store = vi.fn(() => saved.promise)
    configureNativeKeyring({ store, load: async () => null, clear: async () => {} })

    const completed = vi.fn()
    const login = acceptAuthSession(pair, undefined, { native: true }).then(completed)
    await vi.waitFor(() => expect(store).toHaveBeenCalledOnce())
    expect(completed).not.toHaveBeenCalled()

    saved.resolve()
    await login
    expect(completed).toHaveBeenCalledOnce()
  })

  it('clears a native session when logout overlaps a pending keyring write', async () => {
    const write = deferred<void>()
    let stored: string | null = null
    const store = vi.fn(async (token: string) => {
      await write.promise
      stored = token
    })
    configureNativeKeyring({
      store,
      load: async () => stored,
      clear: async () => { stored = null },
    })
    const manager = new AuthSessionManager(async () => reply({ success: true }), base, { native: true })

    const login = acceptAuthSession(pair, undefined, { native: true })
    const cancelledLogin = expect(login).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(store).toHaveBeenCalledOnce())
    const logout = manager.logout()
    write.resolve()

    await cancelledLogin
    await logout
    expect(stored).toBeNull()
    expect(getToken()).toBeNull()
  })

  it('holds startup requests until native restore has refreshed and saved the session', async () => {
    const refresh = deferred<Response>()
    const saved = deferred<void>()
    const store = vi.fn(() => saved.promise)
    configureNativeKeyring({ store, load: async () => pair.refreshToken, clear: async () => {} })
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/refresh'))
        return refresh.promise

      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer access-2')

      return reply({ success: true })
    })
    const manager = new AuthSessionManager(transport, base, { native: true })
    const restoring = manager.restoreSession()
    const request = manager.wrap(getToken)(`${base}/api/books`)

    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1))
    expect(String(transport.mock.calls[0]?.[0])).toBe(`${base}/api/auth/session/refresh`)
    refresh.resolve(reply(next))
    await vi.waitFor(() => expect(store).toHaveBeenCalledWith(next.refreshToken))
    expect(transport).toHaveBeenCalledTimes(1)

    saved.resolve()
    await expect(restoring).resolves.toBe(true)
    await expect(request).resolves.toMatchObject({ status: 200 })
  })
})
