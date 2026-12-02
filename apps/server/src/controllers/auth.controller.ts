import type { OAuthAttempt, OAuthStatus } from '../services/yandex-oauth.service'
import {
  AuthLoginRequestSchema,
  AuthLogoutRequestSchema,
  AuthRefreshRequestSchema,
  AuthRegisterRequestSchema,
  AuthSendCodeRequestSchema,
  AuthUnlinkProviderRequestSchema,
  AuthUpdateUsernameRequestSchema,
  AuthYandexLinkRequestSchema,
  AuthYandexStartRequestSchema,
} from '@injurka/insight-book-contracts'
import { Elysia, t } from 'elysia'
import jwt from 'jsonwebtoken'
import { CORS_HEADERS, FRONTEND_URL, JWT_SECRET } from '../config'
import { ERROR_CODES } from '../constants/error-codes'
import { authSessionService } from '../services/auth-session.service'
import { authService } from '../services/auth.service'
import { completeOAuthAttempt, generateOAuthToken, startOAuthAttempt, takeOAuthAttempt, takeOAuthResult } from '../services/yandex-oauth.service'
import { optionalAuthPlugin } from '../utils/auth'
import {
  assertTrustedCookieOrigin,
  clearRefreshCookie,
  formatSessionResponse,
  getRefreshTokenFromCookie,
  isNativeAuthTransport,
  setRefreshCookie,
} from '../utils/auth-cookies'
import { cachePlugin } from '../utils/cache'
import { AppError, handleElysiaError } from '../utils/errors'
import { PUBLIC_MEDIA_SECURITY_HEADERS } from '../utils/image-upload'
import { logger } from '../utils/logger'
import { createRateLimiter, getClientIp } from '../utils/rate-limit'
import { getOAuthLocale, oauthHeaders, oauthResultPage } from '../views/oauth-result'

const oauthStartLimiter = createRateLimiter(20, 60_000)
const oauthId = t.String({ pattern: '^[A-Za-z0-9_-]{22,128}$' })

function oauthRedirect(location: string | URL) {
  return new Response(null, { status: 302, headers: { ...oauthHeaders, Location: String(location) } })
}

function getLegacyLinkUserId(token: string): number {
  try {
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })

    if (typeof payload !== 'string' && Number.isSafeInteger(payload.userId) && payload.userId > 0)
      return payload.userId
  }
  catch { }

  throw new AppError(401, ERROR_CODES.AUTH.INVALID_TOKEN, 'Invalid token')
}

async function resolveOAuthResult(attempt: OAuthAttempt, code?: string, providerError?: string): Promise<OAuthStatus> {
  if (providerError || !code)
    return { status: 'error', error: providerError === 'access_denied' ? 'cancelled' : 'failed' }

  try {
    if (attempt.linkUserId) {
      await authService.linkYandex(attempt.linkUserId, code)

      return { status: 'success', linked: true }
    }

    const token = await authService.exchangeYandexCode(code)

    if (attempt.mode === 'legacy')
      return { status: 'success', token }

    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })

    if (typeof decoded === 'string' || !Number.isSafeInteger(decoded.userId) || decoded.userId <= 0)
      throw new AppError(401, ERROR_CODES.AUTH.INVALID_TOKEN, 'Invalid token')

    return { status: 'success', ...await authSessionService.create(decoded.userId) }
  }
  catch (error) {
    const conflict = error instanceof AppError && (
      error.code === ERROR_CODES.AUTH.OAUTH_ALREADY_LINKED || error.code === ERROR_CODES.AUTH.EMAIL_ALREADY_EXISTS
    )

    if (!conflict) {
      logger.warn({
        reason: error instanceof AppError ? error.code : error instanceof Error ? error.name : 'unknown',
        action: attempt.linkUserId ? 'link' : 'login',
      }, 'Yandex OAuth callback failed')
    }

    return { status: 'error', error: conflict ? 'account_conflict' : 'failed' }
  }
}

const sessionLimiter = createRateLimiter(60, 60 * 1000)
const authLimiter = createRateLimiter(5, 60 * 1000)

export const authRouter = new Elysia({ prefix: '/api/auth' })
  .use(optionalAuthPlugin)
  .use(cachePlugin)
  .onError(handleElysiaError)
  .post('/login', async ({ body, request }) => {
    authLimiter(getClientIp(request))

    return authService.login(body.login, body.password)
  }, {
    body: AuthLoginRequestSchema,
  })
  .post('/session/login', async ({ body, request, set }) => {
    authLimiter(getClientIp(request))
    const result = await authService.login(body.login, body.password)
    const pair = await authSessionService.create(result.user.id)

    return {
      ...formatSessionResponse(pair, request, set),
      user: result.user,
    }
  }, {
    cache: 'shortPrivate',
    body: AuthLoginRequestSchema,
  })
  .post('/session/refresh', async ({ body, request, set }) => {
    sessionLimiter(getClientIp(request))
    assertTrustedCookieOrigin(request)

    const refreshToken = body?.refreshToken || getRefreshTokenFromCookie(request)

    if (!refreshToken) {
      throw new AppError(401, ERROR_CODES.AUTH.INVALID_TOKEN, 'Refresh token is required')
    }

    const pair = await authSessionService.refresh(refreshToken)

    return formatSessionResponse(pair, request, set)
  }, {
    cache: 'shortPrivate',
    body: AuthRefreshRequestSchema,
  })
  .post('/session/upgrade', async ({ userId, request, set }) => {
    sessionLimiter(getClientIp(request))
    assertTrustedCookieOrigin(request)
    const pair = await authSessionService.create(userId!)

    return formatSessionResponse(pair, request, set)
  }, { requireAuth: true, cache: 'shortPrivate' })
  .post('/session/register', async ({ body, request, set }) => {
    authLimiter(getClientIp(request))
    const result = await authService.register(body.email, body.code, body.password)
    const pair = await authSessionService.create(result.user.id)

    return {
      ...formatSessionResponse(pair, request, set),
      user: result.user,
    }
  }, {
    cache: 'shortPrivate',
    body: AuthRegisterRequestSchema,
  })
  .post('/session/logout', async ({ body, request, set }) => {
    assertTrustedCookieOrigin(request)
    clearRefreshCookie(set, request)
    const refreshToken = body?.refreshToken || getRefreshTokenFromCookie(request)

    if (!refreshToken) {
      return { success: true }
    }

    return authSessionService.revoke(refreshToken)
  }, {
    cache: 'shortPrivate',
    body: AuthLogoutRequestSchema,
  })
  .post('/send-code', async ({ body, request }) => {
    authLimiter(getClientIp(request))

    return authService.sendCode(body.email)
  }, {
    body: AuthSendCodeRequestSchema,
  })
  .post('/register', async ({ body, request }) => {
    authLimiter(getClientIp(request))

    return authService.register(body.email, body.code, body.password)
  }, {
    body: AuthRegisterRequestSchema,
  })
  .post('/yandex/start', async ({ body, request, set }) => {
    oauthStartLimiter(getClientIp(request))
    Object.assign(set.headers, oauthHeaders)
    const sessionId = generateOAuthToken()
    const pollSecret = generateOAuthToken()
    const mode = body.session ?? 'web'
    const locale = getOAuthLocale(body.lang || request.headers.get('Accept-Language') || undefined)
    const state = startOAuthAttempt({ sessionId, pollSecret, mode, locale })
    const { redirectUrl } = await authService.handleYandexAuth(state)

    return { sessionId, pollSecret, redirectUrl }
  }, {
    body: AuthYandexStartRequestSchema,
  })
  .get('/yandex', async ({ query, request }) => {
    oauthStartLimiter(getClientIp(request))
    // Older native clients pass the link credential in the URL.
    const linkUserId = query.linkToken === undefined ? undefined : getLegacyLinkUserId(query.linkToken)
    // Never accept caller-supplied session_id on GET (prevents OAuth session fixation).
    const sessionId = generateOAuthToken()
    const locale = getOAuthLocale(query.lang || request.headers.get('Accept-Language') || undefined)
    const state = startOAuthAttempt({ sessionId, mode: 'web', locale, linkUserId })

    return oauthRedirect((await authService.handleYandexAuth(state)).redirectUrl)
  }, {
    query: t.Object({
      session: t.Optional(t.Literal('web')),
      lang: t.Optional(t.String({ maxLength: 32 })),
      linkToken: t.Optional(t.String({ maxLength: 2048 })),
    }),
  })
  .post('/yandex/link', async ({ userId, body, request, set }) => {
    oauthStartLimiter(getClientIp(request))
    Object.assign(set.headers, oauthHeaders)
    const isDesktop = body.mode === 'desktop' || Boolean(body.sessionId)
    const sessionId = generateOAuthToken()
    const pollSecret = isDesktop ? generateOAuthToken() : undefined
    const state = startOAuthAttempt({
      sessionId,
      pollSecret,
      mode: isDesktop ? 'desktop' : 'web',
      locale: getOAuthLocale(body.locale),
      linkUserId: userId!,
    })
    const { redirectUrl } = await authService.handleYandexAuth(state)

    return { redirectUrl, sessionId, pollSecret }
  }, {
    requireAuth: true,
    body: AuthYandexLinkRequestSchema,
  })
  .get('/yandex/callback', async ({ request }) => {
    const query = new URL(request.url).searchParams
    const state = query.get('state')
    const attempt = state && query.getAll('state').length === 1 ? takeOAuthAttempt(state) : undefined

    if (!attempt) {
      const locale = getOAuthLocale(request.headers.get('Accept-Language') || undefined)

      return oauthResultPage(
        'expired',
        locale,
        new URL('/sign-in', FRONTEND_URL),
        false,
        400,
      )
    }

    const code = query.getAll('code').length === 1 ? query.get('code') ?? undefined : undefined
    const result = await resolveOAuthResult(attempt, code, query.has('error') ? query.get('error') || 'failed' : undefined)
    completeOAuthAttempt(attempt, result)

    if (attempt.mode !== 'web') {
      const page = result.status === 'error'
        ? result.error === 'cancelled' ? 'cancelled' : 'failed'
        : attempt.linkUserId ? 'linked' : 'success'

      return oauthResultPage(
        page,
        attempt.locale,
        new URL('insightbook://auth/yandex/return'),
        true,
      )
    }

    if (attempt.linkUserId) {
      const location = new URL('/settings', FRONTEND_URL)

      if (result.status === 'error')
        location.searchParams.set('oauth_error', result.error)
      else
        location.searchParams.set('oauth_success', 'yandex_linked')

      takeOAuthResult(attempt.sessionId, attempt.pollSecret)

      return oauthRedirect(location)
    }

    const location = new URL('/auth/yandex/callback', FRONTEND_URL)
    location.searchParams.set('session_id', attempt.sessionId)

    return oauthRedirect(location)
  })
  .get('/status', ({ query, request, set }) => {
    sessionLimiter(getClientIp(request))
    Object.assign(set.headers, oauthHeaders)
    const pollSecret = request.headers.get('X-OAuth-Poll-Secret')
    const result = takeOAuthResult(query.session_id, pollSecret)

    if (!result) {
      return { status: 'pending' }
    }

    if (result.status === 'success' && 'refreshToken' in result && result.refreshToken && !isNativeAuthTransport(request)) {
      setRefreshCookie(set, result.refreshToken, request)
      const { refreshToken: _omitted, ...webResult } = result

      return webResult
    }

    return result
  }, { query: t.Object({ session_id: oauthId }) })
  .post('/unlink-provider', async ({ userId, body, request }) => {
    authLimiter(getClientIp(request))

    return authService.unlinkProvider(userId as number, body.provider, body.password)
  }, {
    requireAuth: true,
    body: AuthUnlinkProviderRequestSchema,
  })
  .get('/me', async ({ userId, request }) => {
    if (!userId && request.headers.get('Authorization'))
      throw new AppError(401, ERROR_CODES.AUTH.INVALID_TOKEN, 'Invalid token')

    return authService.getMe(userId)
  }, { cache: 'shortPrivate' })
  .patch('/me/avatar', async ({ userId, body }) => {
    const file = (body as { file: File }).file as File

    if (!file)
      throw new AppError(400, ERROR_CODES.BOOK.FILE_REQUIRED, 'File required')

    return authService.updateAvatar(userId as number, file)
  }, { requireAuth: true })
  .patch('/me/username', async ({ userId, body }) => {
    return authService.updateUsername(userId as number, body.username)
  }, {
    requireAuth: true,
    body: AuthUpdateUsernameRequestSchema,
  })

export const authUploadsRouter = new Elysia({ prefix: '/api/uploads/avatars' })
  .use(cachePlugin)
  .get('/:filename', async ({ params: { filename }, set }) => {
    const fileData = await authService.getAvatarImage(filename)

    if (!fileData) {
      set.status = 404

      return 'Not found'
    }

    set.headers = {
      ...CORS_HEADERS,
      ...PUBLIC_MEDIA_SECURITY_HEADERS,
      'Content-Type': fileData.contentType,
    }

    return Buffer.from(fileData.buffer)
  }, { cache: 'immutable' })
