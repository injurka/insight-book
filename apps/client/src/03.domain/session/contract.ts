import type { AuthLoginDto, AuthRegisterDto, AuthSendCodeDto, UserData } from '~/01.shared/types/models'
import type { ApiRequestOptions } from '~/01.shared/types/requests'
import type { AuthOAuthStatusDomain } from '~/01.shared/types/schemas/auth.schema'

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
