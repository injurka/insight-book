import { z } from 'zod'
import { SubscriptionTierIdSchema } from './subscription'

/** ── Shared User & Auth Entity Schemas ─────────────────────────────────────── */
export const UserDataSchema = z.object({
  id: z.number(),
  username: z.string().default(''),
  email: z.string().nullish(),
  yandexId: z.string().nullish(),
  isYandexLinked: z.boolean().optional(),
  hasPassword: z.boolean().optional(),
  role: z.string().optional(),
  subscriptionTier: SubscriptionTierIdSchema.catch('free').optional(),
  usedTokens: z.number().optional(),
  tokenLimit: z.number().nullish(),
  usedBooks: z.number().optional(),
  bookLimit: z.number().nullish(),
  pushTargetDeckId: z.number().nullish(),
  pushTimeStart: z.string().optional(),
  pushTimeEnd: z.string().optional(),
  pushCount: z.number().optional(),
  timezone: z.string().optional(),
  uiLanguage: z.string().optional(),
  avatarUrl: z.string().nullish().transform(v => v ?? undefined),
})

export const AuthMeResponseSchema = z.object({
  user: UserDataSchema.nullable().default(null),
  mode: z.string().default('single'),
})

export const AuthOAuthStatusSchema = z.object({
  status: z.enum(['pending', 'success', 'error']),
  token: z.string().optional(),
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  expiresIn: z.number().positive().optional(),
  linked: z.boolean().optional(),
  error: z.string().optional(),
})

/**
 * Renewable session response returned by /api/auth/session/* routes.
 * On web, `refreshToken` is delivered exclusively in an HttpOnly cookie (omitted from JSON).
 * On native (Tauri), `refreshToken` is also returned in JSON for OS Keyring persistence.
 */
export const AuthSessionSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(20).optional(),
  expiresIn: z.number().positive(),
})

export const AuthNativeSessionSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(20),
  expiresIn: z.number().positive(),
})

export const AuthLoginResponseSchema = z.object({
  token: z.string().optional(),
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  expiresIn: z.number().positive().optional(),
  user: UserDataSchema,
}).refine(value => !!value.token || !!value.accessToken, 'Missing access token')

export const AuthYandexStartResponseSchema = z.object({
  sessionId: z.string().min(1),
  pollSecret: z.string().min(1),
  redirectUrl: z.string().min(1),
})

export const AuthYandexLinkResponseSchema = z.object({
  redirectUrl: z.string().min(1),
  sessionId: z.string().optional(),
  pollSecret: z.string().optional(),
})

export const AuthAvatarResponseSchema = z.object({
  success: z.boolean().default(true),
  avatarUrl: z.string(),
})

export const AuthUsernameResponseSchema = z.object({
  success: z.boolean().default(true),
  username: z.string(),
})

export const AuthSendCodeResponseSchema = z.object({
  success: z.boolean(),
  message: z.string().default(''),
})

export const AuthUnlinkResponseSchema = z.object({
  success: z.boolean(),
  user: UserDataSchema,
})

/** ── Auth Request DTO Schemas (Standard Schema / Server + Client) ──────────── */
export const AuthLoginRequestSchema = z.object({
  login: z.string().min(1, 'Логин или email обязателен'),
  password: z.string().min(1, 'Пароль обязателен'),
})

export const AuthSendCodeRequestSchema = z.object({
  email: z.string().email('Некорректный email'),
})

export const AuthRegisterRequestSchema = z.object({
  email: z.string().email('Некорректный email'),
  code: z.string().length(6, 'Код должен состоять из 6 цифр'),
  password: z.string().min(6, 'Пароль должен быть не менее 6 символов'),
})

export const AuthRefreshRequestSchema = z.object({
  refreshToken: z.string().min(20).max(200).optional(),
}).optional()

export const AuthLogoutRequestSchema = z.object({
  refreshToken: z.string().min(20).max(200).optional(),
}).optional()

export const AuthUnlinkProviderRequestSchema = z.object({
  provider: z.string().min(1),
  password: z.string().min(1).max(1024).optional(),
})

export const AuthUpdateUsernameRequestSchema = z.object({
  username: z.string().min(2, 'Некорректное имя пользователя'),
})

export const OAuthIdSchema = z.string().regex(/^[\w-]{22,128}$/)

export const AuthYandexStartRequestSchema = z.object({
  session: z.enum(['desktop', 'web']).optional(),
  lang: z.string().max(32).optional(),
})

export const AuthYandexLinkRequestSchema = z.object({
  sessionId: OAuthIdSchema.optional(),
  mode: z.enum(['desktop', 'web']).optional(),
  locale: z.string().max(32).optional(),
})

/** ── Types ─────────────────────────────────────────────────────────────────── */
export type UserDataDomain = z.infer<typeof UserDataSchema>
export type AuthMeResponseDomain = z.infer<typeof AuthMeResponseSchema>
export type AuthOAuthStatusDomain = z.infer<typeof AuthOAuthStatusSchema>
export type AuthSessionDomain = z.infer<typeof AuthSessionSchema>
export type AuthNativeSessionDomain = z.infer<typeof AuthNativeSessionSchema>
export type AuthLoginResponseDomain = z.infer<typeof AuthLoginResponseSchema>
export type AuthYandexStartResponseDomain = z.infer<typeof AuthYandexStartResponseSchema>
export type AuthYandexLinkResponseDomain = z.infer<typeof AuthYandexLinkResponseSchema>
export type AuthAvatarResponseDomain = z.infer<typeof AuthAvatarResponseSchema>
export type AuthUsernameResponseDomain = z.infer<typeof AuthUsernameResponseSchema>
export type AuthSendCodeResponseDomain = z.infer<typeof AuthSendCodeResponseSchema>
export type AuthUnlinkResponseDomain = z.infer<typeof AuthUnlinkResponseSchema>

export type AuthLoginRequestDto = z.infer<typeof AuthLoginRequestSchema>
export type AuthSendCodeRequestDto = z.infer<typeof AuthSendCodeRequestSchema>
export type AuthRegisterRequestDto = z.infer<typeof AuthRegisterRequestSchema>
