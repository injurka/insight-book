import type { UserData } from '~/01.shared/types/models'
import { useQueryCache } from '@pinia/colada'
import {
  authSessionIdentity,
  authSessionSnapshot,
  clearAuthSession,
  getAccessToken,
  hasActiveAuthSession,
  hasAuthSessionHint,
  subscribeAuthSync,
} from '~/00.infrastructure/http/auth-session.service'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { registerAuthContext } from '~/01.shared/lib/auth-context'
import { isTauri } from '~/01.shared/lib/env'
import { captureQueryScope, queryKeys, setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { runSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { UserDataSchema } from '~/01.shared/types/schemas/auth.schema'
import { useRepos } from '~/03.domain/repositories'
import { useSessionEffects } from '../session-effects'

function toErrorStatus(value: unknown): number | null {
  if (value === null || value === undefined)
    return null

  const status = typeof value === 'number' ? value : Number(value)

  return Number.isFinite(status) ? status : null
}

function getErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object')
    return null

  const errObj = error as Record<string, unknown> | null | undefined
  const responseObj = errObj?.response as Record<string, unknown> | null | undefined

  return toErrorStatus(errObj?.status)
    ?? toErrorStatus(errObj?.statusCode)
    ?? toErrorStatus(responseObj?.status)
}

function isInvalidSessionError(error: unknown): boolean {
  const errObj = error as Record<string, unknown> | null | undefined
  const code = typeof errObj?.code === 'string' ? errObj.code : null

  return getErrorStatus(error) === 401 || code === 'INVALID_TOKEN' || code === 'USER_NOT_FOUND'
}

export const useAuthStore = defineStore('auth', () => {
  const repos = useRepos()
  const { trackEvent } = useTracking()
  const queryCache = useQueryCache()

  const user = ref<UserData | null>(null)

  const isSingleMode = ref(false)
  const isAuthReady = ref(false)
  const isAuthRefreshing = ref(false)

  registerAuthContext(() => ({
    userId: user.value?.id ?? null,
    isSingleMode: isSingleMode.value,
  }))
  let authRefreshPromise: Promise<void> | null = null
  let authRefreshToken: string | null = null
  let authRefreshRevision = 0
  const effects = useSessionEffects()
  const stopAuthSync = subscribeAuthSync((eventType) => {
    if (eventType === 'logout' && !isSingleMode.value)
      expireSession({ broadcast: false })
    else if (eventType === 'login')
      void checkAuth()
  })
  onScopeDispose(stopAuthSync)

  /**
   * Synchronous init from localStorage cache.
   * Sets isAuthReady = true immediately — the app can render with cached auth state.
   * Background API refresh happens later via checkAuth().
   */
  function init() {
    loadCachedUserSession()
    isAuthReady.value = true
  }

  function shouldAttemptSessionRestore(): boolean {
    if (getAccessToken() || localStorage.getItem('insight_auth_mode') === 'single')
      return false

    if (typeof navigator !== 'undefined' && !navigator.onLine)
      return false

    return hasAuthSessionHint() || isTauri
  }

  /**
   * Background auth refresh. Restores the RAM access token from HttpOnly cookie
   * (web) or OS Keyring (Tauri) if needed, then syncs user profile via /api/auth/me.
   */
  function checkAuth(): Promise<void> {
    const initialIdentity = authSessionIdentity()

    if (authRefreshPromise && authRefreshToken === initialIdentity)
      return authRefreshPromise

    const revision = ++authRefreshRevision
    const refreshPromise = (async () => {
      isAuthRefreshing.value = true

      try {
        if (shouldAttemptSessionRestore() && repos.auth.restoreSession)
          await repos.auth.restoreSession()

        if (revision !== authRefreshRevision)
          return

        const token = getAccessToken()
        const identity = authSessionIdentity()
        authRefreshToken = identity
        await syncUser(token, identity, revision)
      }
      finally {
        if (revision === authRefreshRevision) {
          isAuthRefreshing.value = false
          isAuthReady.value = true

          if (user.value)
            void activateSession()
        }
      }
    })()

    authRefreshPromise = refreshPromise
    authRefreshToken = initialIdentity
    void refreshPromise.then(() => {
      if (revision === authRefreshRevision) {
        authRefreshPromise = null
        authRefreshToken = null
      }
    }, () => {
      if (revision === authRefreshRevision) {
        authRefreshPromise = null
        authRefreshToken = null
      }
    })

    return refreshPromise
  }

  function invalidateAllUserQueries() {
    queryCache.invalidateQueries({ key: queryKeys.books.all })
    queryCache.invalidateQueries({ key: queryKeys.decks.all })
    queryCache.invalidateQueries({ key: queryKeys.dictionary.all })
    queryCache.invalidateQueries({ key: queryKeys.highlights.all })
    queryCache.invalidateQueries({ key: queryKeys.toc.all })
    queryCache.invalidateQueries({ key: queryKeys.plugins.my })
    queryCache.invalidateQueries({ key: queryKeys.plugins.catalogMine })
  }

  function resetClientSessionState() {
    effects?.reset()
    invalidateAllUserQueries()
    void runSessionCleanup()
  }

  function clearCachedUserSession(options?: { broadcast?: boolean }) {
    clearAuthSession(options)
    localStorage.removeItem('insight_uid')
    localStorage.removeItem('insight_user_data')
    localStorage.removeItem('insight_auth_mode')
    user.value = null
    isSingleMode.value = false
    setAuthQueryScope(null)
    resetClientSessionState()
  }

  function loadCachedUserSession() {
    const hasSession = hasActiveAuthSession()
    const cachedMode = localStorage.getItem('insight_auth_mode')
    const owner = localStorage.getItem('insight_uid')
    const cachedUserJson = localStorage.getItem('insight_user_data')
    let cachedUser: UserData | null = null

    if (cachedUserJson) {
      try {
        const parsed = UserDataSchema.safeParse(JSON.parse(cachedUserJson) as unknown)

        if (parsed.success) {
          if (owner === null || owner === String(parsed.data.id))
            cachedUser = parsed.data
          else
            localStorage.removeItem('insight_user_data')
        }
        else {
          throw new Error('cached user schema mismatch')
        }
      }
      catch (error) {
        console.warn('[Auth Store] Ignoring corrupted cached user session:', error)
        localStorage.removeItem('insight_user_data')
      }
    }

    if (cachedMode)
      isSingleMode.value = cachedMode === 'single'

    if ((hasSession || isSingleMode.value) && cachedUser) {
      user.value = cachedUser
      setAuthQueryScope(String(cachedUser.id))

      queryCache.invalidateQueries({ key: queryKeys.books.all })
    }
    else {
      user.value = null
      isSingleMode.value = false
      setAuthQueryScope(null)
    }
  }

  function handleSyncError(error: unknown) {
    if (isInvalidSessionError(error)) {
      clearCachedUserSession()

      return
    }

    loadCachedUserSession()
  }

  function persistAuthStorage(res: { user: UserData | null, mode: string }) {
    localStorage.setItem('insight_auth_mode', res.mode)

    if (res.user) {
      localStorage.setItem('insight_uid', String(res.user.id))
      localStorage.setItem('insight_user_data', JSON.stringify(res.user))
      setAuthQueryScope(String(res.user.id))

      return
    }

    if (authSessionIdentity())
      clearAuthSession()

    localStorage.removeItem('insight_uid')
    localStorage.removeItem('insight_user_data')
    setAuthQueryScope(null)
  }

  function syncSessionCachesAfterAuthChange(
    previousUserId: number | null,
    nextUserId: number | null,
    previousSingleMode: boolean,
    nextSingleMode: boolean,
  ) {
    const authChanged = previousUserId !== nextUserId || previousSingleMode !== nextSingleMode
    const accountSwitched = previousUserId !== null && previousUserId !== nextUserId
    const signedOut = authChanged && nextUserId === null && !nextSingleMode

    if (accountSwitched || signedOut) {
      resetClientSessionState()

      return
    }

    if (authChanged) {
      effects?.clearMemory()
      invalidateAllUserQueries()
    }
  }

  function applyAuthResponse(res: { user: UserData | null, mode: string }) {
    const previousUserId = user.value?.id ?? null
    const previousSingleMode = isSingleMode.value
    const nextUserId = res.user?.id ?? null
    const nextSingleMode = res.mode === 'single'

    user.value = res.user
    isSingleMode.value = nextSingleMode
    persistAuthStorage(res)
    syncSessionCachesAfterAuthChange(
      previousUserId,
      nextUserId,
      previousSingleMode,
      nextSingleMode,
    )

    if (res.user || nextSingleMode)
      void effects?.sync().catch(() => {})
  }

  function canApplySyncError(error: unknown, revision: number, sameSession: boolean): boolean {
    return sameSession || (revision === authRefreshRevision && !authSessionIdentity() && isInvalidSessionError(error))
  }

  async function syncUser(token: string | null, identity: string | null, revision: number) {
    const cachedMode = localStorage.getItem('insight_auth_mode')
    const hasSameToken = () => authSessionIdentity() === identity && revision === authRefreshRevision

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      loadCachedUserSession()

      return
    }

    if (!token && cachedMode === 'multi') {
      if (isTauri) {
        loadCachedUserSession()
      }
      else {
        isSingleMode.value = false
        user.value = null
        setAuthQueryScope(null)
      }

      return
    }

    try {
      const res = await repos.auth.me()

      if (!hasSameToken())
        return

      applyAuthResponse(res)
    }
    catch (e) {
      if (canApplySyncError(e, revision, hasSameToken()))
        handleSyncError(e)
    }
  }

  async function activateSession() {
    if (!user.value)
      return

    await effects?.activate().catch(error => console.warn('[Session] Activation failed:', error))
  }

  function expireSession(options?: { broadcast?: boolean }) {
    ++authRefreshRevision
    authRefreshPromise = null
    authRefreshToken = null
    isAuthRefreshing.value = false
    clearCachedUserSession(options)
  }

  async function logout() {
    const identity = authSessionIdentity()
    ++authRefreshRevision
    trackEvent('logout')

    await effects?.beforeLogout().catch(error => console.warn('[Session] Logout cleanup failed:', error))

    if (authSessionIdentity() !== identity)
      return

    // logout() clears tokens synchronously before starting remote revocation.
    const revocation = repos.auth.logout()
    expireSession()
    await revocation.catch(error => console.warn('[Auth] Remote session revocation failed:', error))
  }

  function captureProfile() {
    const id = user.value?.id
    const session = authSessionSnapshot()
    const isCurrent = captureQueryScope()

    return (update: (profile: UserData) => UserData) => {
      const current = user.value
      const owner = localStorage.getItem('insight_uid')

      if (!current || current.id !== id || !isCurrent() || authSessionSnapshot() !== session || owner !== String(id))
        throw new DOMException('Session changed during profile update', 'AbortError')

      const next = update(current)

      if (next.id !== id)
        throw new Error('Profile owner mismatch')

      user.value = next
      localStorage.setItem('insight_user_data', JSON.stringify(user.value))
    }
  }

  async function updateAvatar(file: File) {
    const apply = captureProfile()
    const { avatarUrl } = await repos.auth.updateAvatar(file)
    apply(current => ({ ...current, avatarUrl }))
  }

  async function updateUsername(username: string) {
    const apply = captureProfile()
    const res = await repos.auth.updateUsername(username)
    apply(current => ({ ...current, username: res.username }))
  }

  async function unlinkProvider(provider: string, password?: string) {
    const apply = captureProfile()
    const res = await repos.auth.unlinkProvider(provider, password)

    apply(() => res.user)

    return res
  }

  return {
    user,
    isSingleMode,
    isAuthReady,
    isAuthRefreshing,
    init,
    checkAuth,
    activateSession,
    logout,
    expireSession,
    updateAvatar,
    updateUsername,
    unlinkProvider,
  }
})
