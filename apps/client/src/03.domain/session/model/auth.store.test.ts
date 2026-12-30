import type { UserData } from '~/01.shared/types/models'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acceptAuthSession,
  authSessionSnapshot,
  clearAuthSession,
  getAccessToken,
} from '~/00.infrastructure/http/auth-session.service'
import { currentAccountId } from '~/01.shared/lib/query-keys'
import { useAuthStore } from './auth.store'

const profileMocks = {
  updateAvatar: vi.fn(),
  updateUsername: vi.fn(),
  unlinkProvider: vi.fn(),
}
const meMock = vi.fn()
const restoreSessionMock = vi.fn()
const invalidateQueriesMock = vi.fn()

vi.mock('@pinia/colada', () => ({
  useQueryCache: () => ({
    invalidateQueries: invalidateQueriesMock,
  }),
}))

vi.mock('~/03.domain/repositories', () => ({
  useRepos: () => ({
    auth: {
      logout: vi.fn().mockResolvedValue(undefined),
      restoreSession: restoreSessionMock,
      me: meMock,
      ...profileMocks,
    },
  }),
}))

const trackEventMock = vi.fn()

vi.mock('~/00.infrastructure/telemetry/use-tracking', () => ({
  useTracking: () => ({
    trackEvent: trackEventMock,
    trackPageview: vi.fn(),
  }),
}))

function makeUser(overrides: Partial<UserData> = {}): UserData {
  return {
    id: 1,
    username: 'tester',
    role: 'user',
    ...overrides,
  } as UserData
}

describe('authStore - checkAuth', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    clearAuthSession({ broadcast: false })
    localStorage.clear()
    vi.clearAllMocks()
    restoreSessionMock.mockResolvedValue(false)
  })

  async function signIn(id: number, username: string) {
    await acceptAuthSession({ token: `fixture-${id}` }, undefined, { broadcast: false })
    meMock.mockResolvedValue({ mode: 'multi', user: makeUser({ id, username }) })
    await useAuthStore().checkAuth()
  }

  it.each(['unlinkProvider', 'updateUsername', 'updateAvatar'] as const)('discards delayed %s across account switches and re-login', async (method) => {
    const store = useAuthStore()

    for (const id of [2, 1]) {
      await signIn(1, 'first')
      const result = Promise.withResolvers<unknown>()
      profileMocks[method].mockReturnValueOnce(result.promise)
      const pending = method === 'updateAvatar' ? store.updateAvatar(new File(['x'], 'image.png')) : store[method]('fixture')
      store.expireSession({ broadcast: false })
      await signIn(id, 'current')
      result.resolve({ success: true, user: makeUser(), username: 'renamed', avatarUrl: '/avatar-1.png' })
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      const expected = makeUser({ id, username: 'current' })
      expect(store.user).toEqual(expected)
      expect(JSON.parse(localStorage.getItem('insight_user_data') ?? 'null')).toEqual(expected)
      store.init()
      expect(currentAccountId()).toBe(String(id))
    }
  })

  it('only accepts a matching profile and persists successful edits', async () => {
    const store = useAuthStore()
    await signIn(1, 'first')
    profileMocks.unlinkProvider.mockResolvedValueOnce({ user: makeUser({ id: 2 }) })
    await expect(store.unlinkProvider('yandex')).rejects.toThrow()
    expect(store.user?.id).toBe(1)
    profileMocks.unlinkProvider.mockResolvedValueOnce({ user: makeUser() })
    await store.unlinkProvider('yandex')
    profileMocks.updateUsername.mockResolvedValueOnce({ username: 'edited' })
    await store.updateUsername('edited')
    profileMocks.updateAvatar.mockResolvedValueOnce({ avatarUrl: '/new.png' })
    await store.updateAvatar(new File(['x'], 'new.png'))
    const expected = makeUser({ username: 'edited', avatarUrl: '/new.png' })
    expect(store.user).toEqual(expected)
    expect(JSON.parse(localStorage.getItem('insight_user_data') ?? 'null')).toEqual(expected)
  })

  it('does not restore a cached profile for a different owner', () => {
    localStorage.setItem('insight_auth_active', '1')
    localStorage.setItem('insight_uid', '2')
    localStorage.setItem('insight_user_data', JSON.stringify(makeUser()))
    const store = useAuthStore()
    store.init()
    expect(store.user).toBeNull()
    expect(currentAccountId()).toBeNull()
    expect(localStorage.getItem('insight_user_data')).toBeNull()
    expect(localStorage.getItem('insight_uid')).toBe('2')
  })

  it('logs the user in when a RAM token exists and the server responds successfully', async () => {
    const user = makeUser()
    acceptAuthSession({ token: 'token-123' }, undefined, { broadcast: false })
    meMock.mockResolvedValue({ user, mode: 'multi' })

    const store = useAuthStore()
    await store.checkAuth()

    expect(meMock).toHaveBeenCalledTimes(1)
    expect(store.user).toEqual(user)
    expect(store.isSingleMode).toBe(false)
    expect(store.isAuthReady).toBe(true)
    expect(localStorage.getItem('insight_token')).toBeNull()
    expect(localStorage.getItem('insight_uid')).toBe(String(user.id))
    expect(localStorage.getItem('insight_user_data')).toBe(JSON.stringify(user))
    expect(localStorage.getItem('insight_auth_mode')).toBe('multi')
  })

  it('restores RAM session via cookie/keyring when auth hint exists after page reload', async () => {
    const user = makeUser()
    localStorage.setItem('insight_auth_active', '1')
    restoreSessionMock.mockImplementation(async () => {
      acceptAuthSession({ accessToken: 'restored-access', expiresIn: 900 }, undefined, { broadcast: false })

      return true
    })
    meMock.mockResolvedValue({ user, mode: 'multi' })

    const store = useAuthStore()
    await store.checkAuth()

    expect(restoreSessionMock).toHaveBeenCalledTimes(1)
    expect(meMock).toHaveBeenCalledTimes(1)
    expect(getAccessToken()).toBe('restored-access')
    expect(store.user).toEqual(user)
    expect(localStorage.getItem('insight_token')).toBeNull()
  })

  it('keeps a pending sign-in valid when startup confirms the browser is already signed out', async () => {
    meMock.mockResolvedValue({ user: null, mode: 'multi' })
    const snapshot = authSessionSnapshot()

    await useAuthStore().checkAuth()

    expect(authSessionSnapshot()).toBe(snapshot)
    expect(localStorage.getItem('insight_auth_mode')).toBe('multi')
  })

  it('ignores an old auth response after the OAuth callback stores a new token', async () => {
    const user = makeUser({ id: 2, username: 'yandex-user' })
    let resolveOldRequest!: (value: { user: UserData | null, mode: string }) => void
    const oldRequest = new Promise<{ user: UserData | null, mode: string }>((resolve) => {
      resolveOldRequest = resolve
    })
    meMock.mockReturnValueOnce(oldRequest).mockResolvedValueOnce({ user, mode: 'multi' })

    acceptAuthSession({ token: 'old-token' }, undefined, { broadcast: false })
    const store = useAuthStore()
    const oldRefresh = store.checkAuth()

    acceptAuthSession({ token: 'yandex-token' }, undefined, { broadcast: false })
    const newRefresh = store.checkAuth()
    await newRefresh

    resolveOldRequest({ user: null, mode: 'multi' })
    await oldRefresh

    expect(meMock).toHaveBeenCalledTimes(2)
    expect(store.user).toEqual(user)
    expect(store.isAuthRefreshing).toBe(false)
    expect(getAccessToken()).toBe('yandex-token')
  })

  it('applies the user response after access-token rotation within the same session', async () => {
    const pair = { accessToken: 'old-access', expiresIn: 900 }
    acceptAuthSession(pair, 'stable-session', { broadcast: false })
    meMock.mockImplementation(async () => {
      acceptAuthSession({ ...pair, accessToken: 'new-access' }, 'stable-session', { broadcast: false })

      return { user: makeUser(), mode: 'multi' }
    })
    const store = useAuthStore()
    await store.checkAuth()
    expect(store.user).toEqual(makeUser())
    expect(getAccessToken()).toBe('new-access')
  })

  it('clears the token and user when the server returns no user', async () => {
    acceptAuthSession({ token: 'stale-token' }, undefined, { broadcast: false })
    localStorage.setItem('insight_uid', '1')
    localStorage.setItem('insight_user_data', JSON.stringify(makeUser()))
    meMock.mockResolvedValue({ user: null, mode: 'multi' })

    const store = useAuthStore()
    await store.checkAuth()

    expect(store.user).toBeNull()
    expect(store.isSingleMode).toBe(false)
    expect(store.isAuthReady).toBe(true)
    expect(getAccessToken()).toBeNull()
    expect(localStorage.getItem('insight_uid')).toBeNull()
    expect(localStorage.getItem('insight_user_data')).toBeNull()
    expect(localStorage.getItem('insight_auth_mode')).toBe('multi')
  })

  it('falls back to the cached user when the server request fails but an active session and cached user exist', async () => {
    const cachedUser = makeUser({ id: 7, username: 'cached', subscriptionTier: 'student', bookLimit: 12 })
    acceptAuthSession({ token: 'token-123' }, undefined, { broadcast: false })
    localStorage.setItem('insight_user_data', JSON.stringify(cachedUser))
    localStorage.setItem('insight_auth_mode', 'multi')
    meMock.mockRejectedValue(new Error('Network Error'))

    const store = useAuthStore()
    await store.checkAuth()

    expect(store.user).toEqual(cachedUser)
    expect(store.isSingleMode).toBe(false)
    expect(store.isAuthReady).toBe(true)
  })

  it('logs the user out when the server request fails and there is no cached user', async () => {
    acceptAuthSession({ token: 'token-123' }, undefined, { broadcast: false })
    meMock.mockRejectedValue(new Error('401 Unauthorized'))

    const store = useAuthStore()
    await store.checkAuth()

    expect(store.user).toBeNull()
    expect(store.isAuthReady).toBe(true)
  })

  it('logs the user out on 401 even when a cached user exists', async () => {
    const cachedUser = makeUser({ id: 7, username: 'cached' })
    acceptAuthSession({ token: 'token-123' }, undefined, { broadcast: false })
    localStorage.setItem('insight_user_data', JSON.stringify(cachedUser))
    const unauthorized = Object.assign(new Error('Unauthorized'), { status: 401 })
    meMock.mockRejectedValue(unauthorized)

    const store = useAuthStore()
    await store.checkAuth()

    expect(store.user).toBeNull()
    expect(getAccessToken()).toBeNull()
    expect(localStorage.getItem('insight_user_data')).toBeNull()
  })

  it('keeps the cached profile in a new offline tab with an active session hint', async () => {
    const cachedUser = makeUser()
    localStorage.setItem('insight_auth_active', '1')
    localStorage.setItem('insight_auth_mode', 'multi')
    localStorage.setItem('insight_user_data', JSON.stringify(cachedUser))
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    try {
      const store = useAuthStore()
      store.init()
      await store.checkAuth()

      expect(store.user).toEqual(cachedUser)
      expect(meMock).not.toHaveBeenCalled()
    }
    finally {
      online.mockRestore()
    }
  })

  it('does not call the server when there is no token and the cached mode is multi', async () => {
    localStorage.setItem('insight_auth_mode', 'multi')

    const store = useAuthStore()
    await store.checkAuth()

    expect(meMock).not.toHaveBeenCalled()
    expect(store.user).toBeNull()
    expect(store.isSingleMode).toBe(false)
    expect(store.isAuthReady).toBe(true)
  })

  it('still calls the server when there is no token but no cached multi mode (single-mode deployments)', async () => {
    meMock.mockResolvedValue({ user: null, mode: 'single' })

    const store = useAuthStore()
    await store.checkAuth()

    expect(meMock).toHaveBeenCalledTimes(1)
    expect(store.isSingleMode).toBe(true)
    expect(store.user).toBeNull()
  })

  it('ignores a corrupted cached user instead of aborting auth initialization', async () => {
    acceptAuthSession({ token: 'token-123' }, undefined, { broadcast: false })
    localStorage.setItem('insight_user_data', '{broken-json')
    meMock.mockRejectedValue(new Error('Network Error'))

    const store = useAuthStore()
    await store.checkAuth()

    expect(store.user).toBeNull()
    expect(store.isAuthReady).toBe(true)
    expect(localStorage.getItem('insight_user_data')).toBeNull()
  })

  it('clears a cached session when the API says that its user no longer exists', async () => {
    acceptAuthSession({ token: 'stale-token' }, undefined, { broadcast: false })
    localStorage.setItem('insight_user_data', JSON.stringify(makeUser()))
    const missingUser = Object.assign(new Error('User not found'), { status: 404, code: 'USER_NOT_FOUND' })
    meMock.mockRejectedValue(missingUser)

    const store = useAuthStore()
    await store.checkAuth()

    expect(store.user).toBeNull()
    expect(getAccessToken()).toBeNull()
    expect(localStorage.getItem('insight_user_data')).toBeNull()
  })
})

describe('authStore - isSingleMode', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    clearAuthSession({ broadcast: false })
    localStorage.clear()
    vi.clearAllMocks()
    restoreSessionMock.mockResolvedValue(false)
  })

  it('is set to true when the server responds with single mode', async () => {
    const user = makeUser()
    acceptAuthSession({ token: 'token-123' }, undefined, { broadcast: false })
    meMock.mockResolvedValue({ user, mode: 'single' })

    const store = useAuthStore()
    await store.checkAuth()

    expect(store.isSingleMode).toBe(true)
    expect(localStorage.getItem('insight_auth_mode')).toBe('single')
  })

  it('is restored from the cached mode when the server request fails', async () => {
    const cachedUser = makeUser()
    localStorage.setItem('insight_user_data', JSON.stringify(cachedUser))
    localStorage.setItem('insight_auth_mode', 'single')
    meMock.mockRejectedValue(new Error('Network Error'))

    const store = useAuthStore()
    await store.checkAuth()

    // No token, but single mode allows restoring the cached user
    expect(store.isSingleMode).toBe(true)
    expect(store.user).toEqual(cachedUser)
  })

  it('does not restore the cached user on failure when there is no token and mode is not single', async () => {
    localStorage.setItem('insight_user_data', JSON.stringify(makeUser()))
    localStorage.setItem('insight_auth_mode', 'multi')
    meMock.mockRejectedValue(new Error('Network Error'))

    const store = useAuthStore()
    await store.checkAuth()

    expect(store.isSingleMode).toBe(false)
    expect(store.user).toBeNull()
  })
})

describe('authStore - cache invalidation', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    clearAuthSession({ broadcast: false })
    localStorage.clear()
    vi.clearAllMocks()
    restoreSessionMock.mockResolvedValue(false)
  })

  it('invalidates books query cache after successful user authentication', async () => {
    const user = makeUser()
    acceptAuthSession({ token: 'token-123' }, undefined, { broadcast: false })
    meMock.mockResolvedValue({ user, mode: 'multi' })

    const store = useAuthStore()
    await store.checkAuth()

    expect(invalidateQueriesMock).toHaveBeenCalledWith({ key: ['books'] })
  })

  it('invalidates books query cache on logout', async () => {
    const store = useAuthStore()
    await store.logout()

    expect(invalidateQueriesMock).toHaveBeenCalledWith({ key: ['books'] })
  })
})
