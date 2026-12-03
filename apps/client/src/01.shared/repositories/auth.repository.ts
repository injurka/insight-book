import type { ApiRequestOptions } from '~/01.shared/services/api.service'
import type { AuthLoginDto, AuthRegisterDto, AuthSendCodeDto, UserData } from '~/01.shared/types/models'
import type { AuthOAuthStatusDomain } from '~/01.shared/types/schemas/auth.schema'
import { applyAcl } from '~/01.shared/lib/acl'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { api } from '~/01.shared/services/api.service'
import { acceptAuthSession, authSessionSnapshot } from '~/01.shared/services/auth-session.service'
import {
  AuthAvatarResponseSchema,
  AuthLoginResponseSchema,
  AuthMeResponseSchema,
  AuthOAuthStatusSchema,
  AuthSendCodeResponseSchema,
  AuthUnlinkResponseSchema,
  AuthUsernameResponseSchema,
  AuthYandexLinkResponseSchema,
  AuthYandexStartResponseSchema,
} from '~/01.shared/types/schemas/auth.schema'

export interface IAuthRepository {
  logout: () => Promise<void>
  restoreSession?: (options?: { force?: boolean }) => Promise<boolean>
  acceptOAuthSession: (result: AuthOAuthStatusDomain, snapshot?: string) => Promise<void>
  me: () => Promise<{ user: UserData | null, mode: string }>
  startYandexAuth: (data: { session: 'web' | 'desktop', lang: string }, options?: ApiRequestOptions) => Promise<{ sessionId: string, pollSecret: string, redirectUrl: string }>
  startYandexLink: (data: { sessionId?: string, mode?: 'desktop' | 'web', locale: string }, options?: ApiRequestOptions) => Promise<{ redirectUrl: string, sessionId?: string, pollSecret?: string }>
  oauthStatus: (sessionId: string, options?: ApiRequestOptions & { pollSecret?: string }) => Promise<AuthOAuthStatusDomain>
  login: (credentials: AuthLoginDto) => Promise<{ token: string, user: UserData }>
  updateAvatar: (file: File) => Promise<{ avatarUrl: string }>
  updateUsername: (username: string) => Promise<{ username: string }>
  sendCode: (data: AuthSendCodeDto) => Promise<{ success: boolean, message: string }>
  register: (data: AuthRegisterDto) => Promise<{ token: string, user: UserData }>
  unlinkProvider: (provider: string, password?: string) => Promise<{ success: boolean, user: UserData }>
}

async function acceptLogin(value: { token?: string, accessToken?: string, refreshToken?: string, expiresIn?: number }) {
  try {
    await acceptAuthSession(value)
  }
  catch (error) {
    api.auth.discardSession(value)
    throw error
  }

  for (const key of ['insight_uid', 'insight_user_data', 'insight_auth_mode'])
    localStorage.removeItem(key)

  setAuthQueryScope(null)
}

export class DefaultAuthRepository implements IAuthRepository {
  async logout() {
    await api.auth.logout()
  }

  async restoreSession(options?: { force?: boolean }) {
    return api.auth.restoreSession(options)
  }

  async acceptOAuthSession(result: AuthOAuthStatusDomain, snapshot = authSessionSnapshot()) {
    if (authSessionSnapshot() !== snapshot) {
      api.auth.discardSession(result)
      throw new DOMException('Login cancelled', 'AbortError')
    }

    await acceptLogin(applyAcl(AuthOAuthStatusSchema, result, 'auth.acceptOAuthSession()'))
  }

  async me() {
    const raw = await api.auth.me()

    return applyAcl(AuthMeResponseSchema, raw, 'auth.me()')
  }

  async startYandexAuth(data: { session: 'web' | 'desktop', lang: string }, options?: ApiRequestOptions) {
    const raw = await api.auth.startYandexAuth(data, options)

    return applyAcl(AuthYandexStartResponseSchema, raw, 'auth.startYandexAuth()')
  }

  async startYandexLink(data: { sessionId?: string, mode?: 'desktop' | 'web', locale: string }, options?: ApiRequestOptions) {
    const raw = await api.auth.startYandexLink(data, options)

    return applyAcl(AuthYandexLinkResponseSchema, raw, 'auth.startYandexLink()')
  }

  async oauthStatus(sessionId: string, options?: ApiRequestOptions & { pollSecret?: string }) {
    const raw = await api.auth.oauthStatus(sessionId, options)

    return applyAcl(AuthOAuthStatusSchema, raw, 'auth.oauthStatus()')
  }

  async login(credentials: AuthLoginDto) {
    const snapshot = authSessionSnapshot()
    const result = applyAcl(AuthLoginResponseSchema, await api.auth.login(credentials), 'auth.login()')

    if (authSessionSnapshot() !== snapshot) {
      api.auth.discardSession(result)
      throw new DOMException('Login cancelled', 'AbortError')
    }

    await acceptLogin(result)

    return { ...result, token: result.accessToken || result.token! }
  }

  async sendCode(data: AuthSendCodeDto) {
    const raw = await api.auth.sendCode(data)

    return applyAcl(AuthSendCodeResponseSchema, raw, 'auth.sendCode()')
  }

  async register(data: AuthRegisterDto) {
    const snapshot = authSessionSnapshot()
    const result = applyAcl(AuthLoginResponseSchema, await api.auth.register(data), 'auth.register()')

    if (authSessionSnapshot() !== snapshot) {
      api.auth.discardSession(result)
      throw new DOMException('Registration cancelled', 'AbortError')
    }

    await acceptLogin(result)

    return { ...result, token: result.accessToken || result.token! }
  }

  async updateAvatar(file: File) {
    const raw = await api.auth.updateAvatar(file)
    const parsed = applyAcl(AuthAvatarResponseSchema, raw, 'auth.updateAvatar()')

    return { avatarUrl: parsed.avatarUrl }
  }

  async updateUsername(username: string) {
    const raw = await api.auth.updateUsername(username)
    const parsed = applyAcl(AuthUsernameResponseSchema, raw, 'auth.updateUsername()')

    return { username: parsed.username }
  }

  async unlinkProvider(provider: string, password?: string) {
    const raw = await api.auth.unlinkProvider(provider, password)

    return applyAcl(AuthUnlinkResponseSchema, raw, 'auth.unlinkProvider()')
  }
}

export const authRepository: IAuthRepository = new DefaultAuthRepository()
