import type { AuthSessionDomain } from '../types/schemas/auth.schema'
import { isTauri } from '~/01.shared/lib/env'
import { AuthSessionSchema } from '../types/schemas/auth.schema'
import { clearNativeRefreshToken, loadNativeRefreshToken, storeNativeRefreshToken } from './native-keyring.service'

const LEGACY_SESSION_KEY = 'insight_session'
const LEGACY_TOKEN_KEY = 'insight_token'
const AUTH_HINT_KEY = 'insight_auth_active'
const AUTH_SYNC_STORAGE_KEY = 'insight_auth_sync'
const AUTH_SYNC_CHANNEL = 'insight-auth-sync'

interface MemorySession {
  id: string
  accessToken: string
  expiresAt: number
  renewable: boolean
  refreshToken?: string
}

export interface AuthSessionManagerOptions {
  native?: boolean
}

type Transport = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

let memorySession: MemorySession | null = null
let sessionRevision = 0
let broadcastChannel: BroadcastChannel | null = null

function getBroadcastChannel(): BroadcastChannel | null {
  if (isTauri || typeof BroadcastChannel === 'undefined')
    return null

  if (!broadcastChannel) {
    try {
      broadcastChannel = new BroadcastChannel(AUTH_SYNC_CHANNEL)
    }
    catch {
      return null
    }
  }

  return broadcastChannel
}

function notifyOtherTabs(type: 'login' | 'logout'): void {
  if (isTauri)
    return

  const payload = { type, at: Date.now() }

  try {
    getBroadcastChannel()?.postMessage(payload)
  }
  catch { }

  try {
    // Non-secret timestamp marker for browsers without BroadcastChannel support
    localStorage.setItem(AUTH_SYNC_STORAGE_KEY, JSON.stringify(payload))
  }
  catch { }
}

export function subscribeAuthSync(listener: (type: 'login' | 'logout') => void): () => void {
  const cleanups: Array<() => void> = []
  const channel = getBroadcastChannel()

  if (channel) {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown } | null

      if (data?.type === 'login' || data?.type === 'logout')
        listener(data.type)
    }
    channel.addEventListener('message', onMessage)
    cleanups.push(() => channel.removeEventListener('message', onMessage))
  }

  if (typeof window !== 'undefined') {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_SYNC_STORAGE_KEY || !event.newValue)
        return

      try {
        const parsed = JSON.parse(event.newValue) as { type?: unknown }

        if (parsed.type === 'login' || parsed.type === 'logout')
          listener(parsed.type)
      }
      catch { }
    }
    window.addEventListener('storage', onStorage)
    cleanups.push(() => window.removeEventListener('storage', onStorage))
  }

  return () => {
    for (const cleanup of cleanups)
      cleanup()
  }
}

function purgeLegacyLocalStorageTokens(): void {
  try {
    localStorage.removeItem(LEGACY_SESSION_KEY)
    localStorage.removeItem(LEGACY_TOKEN_KEY)
  }
  catch { }
}

function setAuthHint(active: boolean): void {
  try {
    if (active)
      localStorage.setItem(AUTH_HINT_KEY, '1')
    else
      localStorage.removeItem(AUTH_HINT_KEY)
  }
  catch { }
}

export function hasAuthSessionHint(): boolean {
  try {
    return localStorage.getItem(AUTH_HINT_KEY) === '1'
  }
  catch {
    return false
  }
}

export function hasLegacyStoredAuth(): boolean {
  try {
    return Boolean(localStorage.getItem(LEGACY_SESSION_KEY) || localStorage.getItem(LEGACY_TOKEN_KEY))
  }
  catch {
    return false
  }
}

function consumeLegacyStoredAuth(): { refreshToken?: string, legacyAccessToken?: string } | null {
  try {
    const rawSession = localStorage.getItem(LEGACY_SESSION_KEY)
    const rawToken = localStorage.getItem(LEGACY_TOKEN_KEY)

    if (!rawSession && !rawToken)
      return null

    localStorage.removeItem(LEGACY_SESSION_KEY)
    localStorage.removeItem(LEGACY_TOKEN_KEY)

    if (rawSession) {
      try {
        const parsed = JSON.parse(rawSession) as { refreshToken?: unknown }

        if (typeof parsed?.refreshToken === 'string' && parsed.refreshToken.length >= 20)
          return { refreshToken: parsed.refreshToken }
      }
      catch { }
    }

    if (rawToken)
      return { legacyAccessToken: rawToken }
  }
  catch { }

  return null
}

export function getAccessToken(): string | null {
  return memorySession?.accessToken ?? null
}

export function hasActiveAuthSession(): boolean {
  return Boolean(memorySession?.accessToken || hasAuthSessionHint())
}

export function authSessionIdentity(): string | null {
  return memorySession?.id ?? null
}

export function authSessionSnapshot(): string {
  return `${sessionRevision}:${authSessionIdentity() || ''}`
}

export function expireMemorySessionForTests(): void {
  if (memorySession)
    memorySession = { ...memorySession, expiresAt: 0 }
}

export function clearAuthSession(options?: { broadcast?: boolean, clearNative?: boolean }): void {
  ++sessionRevision
  memorySession = null
  purgeLegacyLocalStorageTokens()
  setAuthHint(false)

  if (options?.clearNative === true || (options?.clearNative !== false && isTauri)) {
    void clearNativeRefreshToken().catch(() => {})
  }

  if (options?.broadcast !== false) {
    notifyOtherTabs('logout')
  }
}

function buildMemorySession(
  accessToken: string,
  parsed: ReturnType<typeof AuthSessionSchema.safeParse>,
  sessionId: string,
  nativeMode: boolean,
): MemorySession {
  if (!parsed.success) {
    return {
      id: sessionId,
      accessToken,
      expiresAt: Number.POSITIVE_INFINITY,
      renewable: false,
    }
  }

  return {
    id: sessionId,
    accessToken: parsed.data.accessToken,
    expiresAt: Date.now() + parsed.data.expiresIn * 1000,
    renewable: true,
    refreshToken: nativeMode ? parsed.data.refreshToken : undefined,
  }
}

function persistNativeRefreshToken(nativeMode: boolean, refreshToken?: string): void {
  if (!nativeMode || !refreshToken)
    return

  void storeNativeRefreshToken(refreshToken).catch((err) => {
    console.warn('[AuthSession] Failed to persist refresh token to native keyring:', err)
  })
}

function resolveSessionId(id: string | undefined, isRenewable: boolean, accessToken: string): string {
  if (id)
    return id

  return isRenewable ? crypto.randomUUID() : accessToken
}

export function acceptAuthSession(value: { token?: string, accessToken?: string, refreshToken?: string, expiresIn?: number }, id?: string, options?: { broadcast?: boolean, native?: boolean }): void {
  const accessToken = value.accessToken || value.token

  if (!accessToken)
    throw new Error('Missing access token')

  if (value.accessToken !== undefined)
    AuthSessionSchema.parse(value)

  const parsed = AuthSessionSchema.safeParse(value)
  const sessionId = resolveSessionId(id, parsed.success, accessToken)
  const sameSession = authSessionIdentity() === sessionId
  const nativeMode = options?.native ?? isTauri

  memorySession = buildMemorySession(
    accessToken,
    parsed,
    sessionId,
    nativeMode,
  )
  persistNativeRefreshToken(nativeMode, memorySession.refreshToken)

  // Never keep access or refresh tokens in localStorage
  purgeLegacyLocalStorageTokens()
  setAuthHint(true)

  if (sameSession)
    return

  ++sessionRevision

  if (options?.broadcast !== false)
    notifyOtherTabs('login')
}

function cancelled(): Error {
  return new DOMException('Session changed during request', 'AbortError')
}

async function serialized<T>(name: string, run: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request)
    return navigator.locks.request(name, run)

  return run()
}

function needsRenewal(session: MemorySession | null, failedToken: string | undefined, retryAt: number): boolean {
  if (!session)
    return false

  if (failedToken && session.accessToken !== failedToken)
    return false

  if (session.renewable) {
    if (!failedToken && session.expiresAt > Date.now() + 30_000)
      return false

    return true
  }

  return Date.now() >= retryAt
}

function assertSession(identity: string | null): void {
  if (authSessionIdentity() !== identity)
    throw cancelled()
}

function requestHeaders(input: RequestInfo | URL, init?: RequestInit, token?: string | null): Headers {
  const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined))

  if (token)
    headers.set('Authorization', `Bearer ${token}`)
  else
    headers.delete('Authorization')

  return headers
}

function shouldRetry(response: Response, token: string | null): boolean {
  return response.status === 401 && !!token && !!memorySession?.renewable
}

/**
 * Manages RAM-only access tokens backed by HttpOnly refresh cookies on web
 * and native OS Keyring / Android Keystore on Tauri.
 */
export class AuthSessionManager {
  private pending: Promise<void> | null = null
  private restorePending: Promise<boolean> | null = null
  private legacyRetryAt = 0
  private readonly native: boolean

  constructor(private transport: Transport, private baseUrl: string, options?: AuthSessionManagerOptions) {
    this.baseUrl = new URL(baseUrl || '/', location.origin).href.replace(/\/$/, '')
    this.native = options?.native ?? isTauri
  }

  private async sessionRequest(path: string, body?: object, token?: string): Promise<Response> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(this.native ? { 'X-Auth-Transport': 'native' } : {}),
    }

    return this.transport(`${this.baseUrl}/api/auth/session/${path}`, {
      method: 'POST',
      headers,
      body: body ? JSON.stringify(body) : '{}',
      credentials: this.native ? undefined : 'include',
      signal: AbortSignal.timeout(20_000),
      cache: 'no-store',
    })
  }

  private async restoreFromLegacyAuth(): Promise<boolean | null> {
    const legacy = consumeLegacyStoredAuth()

    if (legacy?.refreshToken)
      return this.exchangeRefreshToken(legacy.refreshToken)

    if (legacy?.legacyAccessToken)
      return this.upgradeLegacyAccessToken(legacy.legacyAccessToken)

    return null
  }

  private async runRestoreSession(force?: boolean): Promise<boolean> {
    if (memorySession?.accessToken)
      return true

    const legacyRestored = await this.restoreFromLegacyAuth()

    if (legacyRestored !== null)
      return legacyRestored

    if (this.native) {
      const storedRefresh = await loadNativeRefreshToken().catch(() => null)

      return storedRefresh ? this.exchangeRefreshToken(storedRefresh) : false
    }

    if (!force && !hasAuthSessionHint())
      return false

    return this.exchangeRefreshToken(undefined)
  }

  async restoreSession(options?: { force?: boolean }): Promise<boolean> {
    if (memorySession?.accessToken)
      return true

    if (this.restorePending)
      return this.restorePending

    this.restorePending = serialized(`insight-auth-restore:${this.baseUrl}`, () => this.runRestoreSession(options?.force)).finally(() => {
      this.restorePending = null
    })

    return this.restorePending
  }

  private async exchangeRefreshToken(refreshToken?: string): Promise<boolean> {
    const snapshot = authSessionSnapshot()

    try {
      const response = await this.sessionRequest('refresh', refreshToken ? { refreshToken } : {})

      if (authSessionSnapshot() !== snapshot)
        return Boolean(memorySession?.accessToken)

      if (!response.ok) {
        if (response.status === 401 || response.status === 403)
          clearAuthSession({ broadcast: false, clearNative: this.native })

        return false
      }

      const pair = AuthSessionSchema.parse(await response.json())

      if (authSessionSnapshot() !== snapshot) {
        this.revokeDiscardedPair(pair)

        return Boolean(memorySession?.accessToken)
      }

      acceptAuthSession(pair, undefined, { broadcast: false, native: this.native })

      return true
    }
    catch {
      return false
    }
  }

  private async upgradeLegacyAccessToken(legacyToken: string): Promise<boolean> {
    const snapshot = authSessionSnapshot()

    try {
      const response = await this.sessionRequest('upgrade', undefined, legacyToken)

      if (authSessionSnapshot() !== snapshot)
        return Boolean(memorySession?.accessToken)

      if (!response.ok) {
        if (response.status === 401 || response.status === 403)
          clearAuthSession({ broadcast: false, clearNative: this.native })

        return false
      }

      const pair = AuthSessionSchema.parse(await response.json())
      acceptAuthSession(pair, undefined, { broadcast: false, native: this.native })

      return true
    }
    catch {
      return false
    }
  }

  async logout(): Promise<void> {
    const refreshToken = memorySession?.refreshToken
      ?? (this.native ? await loadNativeRefreshToken().catch(() => null) : null)

    clearAuthSession({ broadcast: true, clearNative: this.native })

    if (this.native) {
      if (!refreshToken)
        return

      const response = await this.sessionRequest('logout', { refreshToken })

      if (!response.ok)
        throw new Error('Could not revoke the remote session')

      return
    }

    const response = await this.sessionRequest('logout', refreshToken ? { refreshToken } : {})

    if (!response.ok)
      throw new Error('Could not revoke the remote session')
  }

  private async rotateOnServer(session: MemorySession): Promise<Response> {
    if (session.renewable) {
      if (this.native) {
        const refreshToken = session.refreshToken ?? await loadNativeRefreshToken().catch(() => null)

        if (!refreshToken)
          return new Response(null, { status: 401 })

        return this.sessionRequest('refresh', { refreshToken })
      }

      return this.sessionRequest('refresh', {})
    }

    return this.sessionRequest('upgrade', undefined, session.accessToken)
  }

  private async renew(failedToken?: string): Promise<void> {
    const identity = authSessionIdentity()

    if (!identity)
      return

    const session = memorySession

    if (!session || !needsRenewal(session, failedToken, this.legacyRetryAt))
      return

    const response = await this.rotateOnServer(session)

    if (authSessionIdentity() !== identity)
      await this.checkRotationResponse(response, identity)

    if (!session.renewable && !response.ok) {
      // Keep existing 30-day sessions usable against older deployments.
      this.legacyRetryAt = Date.now() + 300_000

      return
    }

    this.checkRefreshStatus(response)
    const pair: AuthSessionDomain = AuthSessionSchema.parse(await response.json())

    if (authSessionIdentity() !== identity) {
      this.revokeDiscardedPair(pair)
      throw cancelled()
    }

    acceptAuthSession(pair, identity, { broadcast: false, native: this.native })
  }

  private revokeDiscardedPair(pair: AuthSessionDomain): void {
    void this.sessionRequest('logout', pair.refreshToken ? { refreshToken: pair.refreshToken } : {}).catch(() => {})
  }

  discard(value: unknown): void {
    const pair = AuthSessionSchema.safeParse(value)

    if (pair.success)
      this.revokeDiscardedPair(pair.data)
  }

  private async checkRotationResponse(response: Response, identity: string): Promise<void> {
    if (authSessionIdentity() === identity)
      return

    if (response.ok) {
      const pair = AuthSessionSchema.safeParse(await response.json())

      if (pair.success)
        this.revokeDiscardedPair(pair.data)
    }

    throw cancelled()
  }

  private checkRefreshStatus(response: Response): void {
    if (response.ok)
      return

    if (response.status === 401 || response.status === 403)
      clearAuthSession({ broadcast: true, clearNative: this.native })

    throw Object.assign(new Error('Session refresh failed'), { status: response.status })
  }

  async ensure(failedToken?: string): Promise<void> {
    if (!this.pending) {
      this.pending = serialized(`insight-auth:${this.baseUrl}`, () => this.renew(failedToken)).finally(() => {
        this.pending = null
      })
    }

    await this.pending

    // A proactive request may have completed without rotating the token.
    if (failedToken && memorySession?.accessToken === failedToken)
      await serialized(`insight-auth:${this.baseUrl}`, () => this.renew(failedToken))
  }

  private isOwnApi(url: URL): boolean {
    const base = new URL(this.baseUrl)

    return url.origin === base.origin && url.pathname.startsWith(`${base.pathname.replace(/\/$/, '')}/api/`)
  }

  private isCredentialRoute(url: URL): boolean {
    const path = url.pathname.slice(new URL(this.baseUrl).pathname.replace(/\/$/, '').length)

    return /^\/api\/auth\/(?:session\/|(?:login|register|send-code|status|yandex)\/?$)/.test(path)
  }

  private async authenticatedRequest(input: RequestInfo | URL, init: RequestInit | undefined, getToken: () => string | null): Promise<Response> {
    const identity = authSessionIdentity()

    if (identity)
      await this.ensure()

    init?.signal?.throwIfAborted()
    assertSession(identity)
    const token = getToken()
    const headers = requestHeaders(input, init, token)
    const retryInput = input instanceof Request ? input.clone() : input
    const response = await this.transport(input, { ...init, headers })
    assertSession(identity)

    if (!shouldRetry(response, token))
      return response

    await this.ensure(token!)
    init?.signal?.throwIfAborted()
    assertSession(identity)
    headers.set('Authorization', `Bearer ${getToken()}`)
    // Only an unauthenticated response is retried; network failures never replay writes.
    const retry = await this.transport(retryInput, { ...init, headers })
    assertSession(identity)

    return retry
  }

  wrap(getToken: () => string | null): Transport {
    return async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), this.baseUrl)

      if (!this.isOwnApi(url)) {
        const headers = requestHeaders(input, init)
        headers.delete('X-Custom-Llm-Url')
        headers.delete('X-Custom-Llm-Key')
        headers.delete('X-Custom-Llm-Model')

        return this.transport(input, { ...init, headers })
      }

      if (this.isCredentialRoute(url)) {
        const headers = requestHeaders(input, init)

        if (this.native)
          headers.set('X-Auth-Transport', 'native')

        return this.transport(input, {
          ...init,
          headers,
          credentials: this.native ? init?.credentials : 'include',
        })
      }

      return this.authenticatedRequest(input, init, getToken)
    }
  }
}
