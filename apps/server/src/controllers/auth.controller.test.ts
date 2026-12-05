import { describe, expect, it, spyOn } from 'bun:test'
import { Elysia } from 'elysia'
import jwt from 'jsonwebtoken'
import { FRONTEND_URL, JWT_SECRET } from '../config'
import { authSessionService } from '../services/auth-session.service'
import { authService } from '../services/auth.service'
import { REFRESH_COOKIE_NAME } from '../utils/auth-cookies'
import { authRouter } from './auth.controller'

const pair = { accessToken: 'test-access', refreshToken: 'test-refresh-token-long-enough', expiresIn: 900 }
const webPair = { accessToken: pair.accessToken, expiresIn: pair.expiresIn }

describe('Renewable desktop & web authentication routes', () => {
  it('rejects expired access tokens on me and upgrade, and upgrades valid legacy tokens', async () => {
    const create = spyOn(authSessionService, 'create').mockResolvedValue(pair)

    try {
      const app = new Elysia().use(authRouter)

      for (const path of ['me', 'session/upgrade']) {
        const response = await app.handle(new Request(`http://localhost/api/auth/${path}`, {
          method: path === 'me' ? 'GET' : 'POST',
          headers: { Authorization: `Bearer ${jwt.sign({ userId: 991 }, JWT_SECRET, { expiresIn: -1 })}` },
        }))
        expect(response.status).toBe(401)
      }

      expect(create).not.toHaveBeenCalled()

      // Native clients receive full token pair in JSON (for OS Keyring)
      const nativeUpgrade = await app.handle(new Request('http://localhost/api/auth/session/upgrade', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${jwt.sign({ userId: 991 }, JWT_SECRET)}`,
          'X-Auth-Transport': 'native',
        },
      }))
      expect(await nativeUpgrade.json()).toEqual(pair)
      expect(nativeUpgrade.headers.get('Set-Cookie')).toBeNull()

      // Web clients receive HttpOnly refresh cookie and omit refreshToken from JSON
      const webUpgrade = await app.handle(new Request('http://localhost/api/auth/session/upgrade', {
        method: 'POST',
        headers: { Authorization: `Bearer ${jwt.sign({ userId: 991 }, JWT_SECRET)}` },
      }))
      expect(await webUpgrade.json()).toEqual(webPair)
      const setCookie = webUpgrade.headers.get('Set-Cookie') ?? ''
      expect(setCookie).toContain(`${REFRESH_COOKIE_NAME}=${encodeURIComponent(pair.refreshToken)}`)
      expect(setCookie).toContain('HttpOnly')
      expect(setCookie).toContain('Path=/api/auth')
      expect(create).toHaveBeenCalledWith(991)
    }
    finally { create.mockRestore() }
  })

  it('redirects web OAuth with a one-use session id and delivers refresh token via HttpOnly cookie', async () => {
    const exchange = spyOn(authService, 'exchangeYandexCode').mockResolvedValue(jwt.sign({ userId: 991 }, JWT_SECRET))
    const create = spyOn(authSessionService, 'create').mockResolvedValue(pair)

    try {
      const app = new Elysia().use(authRouter)
      const start = await app.handle(new Request('http://localhost/api/auth/yandex?session=web'))
      const state = new URL(start.headers.get('Location')!).searchParams.get('state')!
      const callback = await app.handle(new Request(`http://localhost/api/auth/yandex/callback?code=test&state=${state}`))
      expect(callback.status).toBe(302)
      const location = new URL(callback.headers.get('Location')!)
      expect(location.pathname).toBe('/auth/yandex/callback')
      expect(location.searchParams.get('token')).toBeNull()
      expect(location.searchParams.get('refreshToken')).toBeNull()
      const sessionId = location.searchParams.get('session_id')!
      const response = await app.handle(new Request(`http://localhost/api/auth/status?session_id=${sessionId}`))
      expect(await response.json()).toEqual({ status: 'success', ...webPair })
      const setCookie = response.headers.get('Set-Cookie') ?? ''
      expect(setCookie).toContain(`${REFRESH_COOKIE_NAME}=${encodeURIComponent(pair.refreshToken)}`)
      expect(setCookie).toContain('HttpOnly')
    }
    finally {
      exchange.mockRestore()
      create.mockRestore()
    }
  })

  it('returns private token pairs for native clients and uses HttpOnly cookies on web', async () => {
    const user = { id: 991, username: 'test', role: 'admin' as const }
    const login = spyOn(authService, 'login').mockResolvedValue({ token: 'legacy-token', user })
    const create = spyOn(authSessionService, 'create').mockResolvedValue(pair)
    const refresh = spyOn(authSessionService, 'refresh').mockResolvedValue(pair)
    const revoke = spyOn(authSessionService, 'revoke').mockResolvedValue({ success: true })

    try {
      const app = new Elysia().use(authRouter)

      // 1. Native transport (Tauri Desktop / Android) — JSON refreshToken, no cookie
      for (const [route, body, expected] of [
        ['login', { login: 'test', password: 'test' }, { ...pair, user }],
        ['refresh', { refreshToken: pair.refreshToken }, pair],
        ['logout', { refreshToken: pair.refreshToken }, { success: true }],
      ] as const) {
        const response = await app.handle(new Request(`http://localhost/api/auth/session/${route}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Auth-Transport': 'native',
            'X-Forwarded-For': 'desktop-route-test',
          },
          body: JSON.stringify(body),
        }))
        expect(response.status).toBe(200)
        expect(response.headers.get('Cache-Control')).toContain('no-store')
        expect(await response.json()).toEqual(expected)
      }

      // 2. Web transport — HttpOnly cookie, refreshToken omitted from JSON
      const webLogin = await app.handle(new Request('http://localhost/api/auth/session/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': 'web-route-test',
        },
        body: JSON.stringify({ login: 'test', password: 'test' }),
      }))
      expect(webLogin.status).toBe(200)
      expect(await webLogin.json()).toEqual({ ...webPair, user })
      expect(webLogin.headers.get('Set-Cookie')).toContain(`${REFRESH_COOKIE_NAME}=`)
      expect(webLogin.headers.get('Set-Cookie')).toContain('HttpOnly')

      const webRefresh = await app.handle(new Request('http://localhost/api/auth/session/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cookie': `${REFRESH_COOKIE_NAME}=${encodeURIComponent(pair.refreshToken)}`,
          'X-Forwarded-For': 'web-route-test',
        },
        body: '{}',
      }))
      expect(webRefresh.status).toBe(200)
      expect(await webRefresh.json()).toEqual(webPair)
      expect(webRefresh.headers.get('Set-Cookie')).toContain('HttpOnly')

      const webLogout = await app.handle(new Request('http://localhost/api/auth/session/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cookie': `${REFRESH_COOKIE_NAME}=${encodeURIComponent(pair.refreshToken)}`,
          'X-Forwarded-For': 'web-route-test',
        },
        body: '{}',
      }))
      expect(webLogout.status).toBe(200)
      expect(await webLogout.json()).toEqual({ success: true })
      expect(webLogout.headers.get('Set-Cookie')).toContain('Max-Age=0')

      expect(create).toHaveBeenCalledWith(user.id)
      expect(refresh).toHaveBeenCalledWith(pair.refreshToken)
      expect(revoke).toHaveBeenCalledWith(pair.refreshToken)
    }
    finally {
      login.mockRestore()
      create.mockRestore()
      refresh.mockRestore()
      revoke.mockRestore()
    }
  })

  it('delivers Yandex desktop token pairs once via server-issued poll secret and blocks fixation', async () => {
    const legacyToken = jwt.sign({ userId: 991 }, JWT_SECRET)
    const exchange = spyOn(authService, 'exchangeYandexCode').mockResolvedValue(legacyToken)
    const create = spyOn(authSessionService, 'create').mockResolvedValue(pair)

    try {
      const app = new Elysia().use(authRouter)
      const startRes = await app.handle(new Request('http://localhost/api/auth/yandex/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.10' },
        body: JSON.stringify({ session: 'desktop', lang: 'en' }),
      }))
      expect(startRes.status).toBe(200)
      const { sessionId, pollSecret, redirectUrl } = await startRes.json()
      expect(sessionId).toBeTruthy()
      expect(pollSecret).toBeTruthy()
      const state = new URL(redirectUrl).searchParams.get('state')!
      const callback = await app.handle(new Request(`http://localhost/api/auth/yandex/callback?code=test&state=${encodeURIComponent(state)}`))
      expect(callback.status).toBe(200)

      // Missing or wrong poll secret must be rejected without consuming the result
      const unauthorizedPoll = await app.handle(new Request(`http://localhost/api/auth/status?session_id=${sessionId}`, {
        headers: { 'X-Forwarded-For': '10.0.0.10' },
      }))
      expect(unauthorizedPoll.status).toBe(403)

      const poll = () => app.handle(new Request(`http://localhost/api/auth/status?session_id=${sessionId}`, {
        headers: {
          'X-OAuth-Poll-Secret': pollSecret,
          'X-Auth-Transport': 'native',
          'X-Forwarded-For': '10.0.0.10',
        },
      }))
      const response = await poll()
      expect(response.status).toBe(200)
      expect(response.headers.get('Cache-Control')).toContain('no-store')
      expect(await response.json()).toEqual({ status: 'success', ...pair })
      expect(await (await poll()).json()).toEqual({ status: 'pending' })

      expect(create).toHaveBeenCalledTimes(1)
      expect(create).toHaveBeenCalledWith(991)
    }
    finally {
      exchange.mockRestore()
      create.mockRestore()
    }
  })
})

it('checks Origin before refreshing or revoking a cookie-backed session', async () => {
  const refresh = spyOn(authSessionService, 'refresh').mockResolvedValue(pair)
  const revoke = spyOn(authSessionService, 'revoke').mockResolvedValue({ success: true })
  const app = new Elysia().use(authRouter)

  try {
    for (const [route, service] of [['refresh', refresh], ['logout', revoke]] as const) {
      const sessionRequest = (origin: string) => new Request(`http://localhost/api/auth/session/${route}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Origin': origin,
          'Cookie': `${REFRESH_COOKIE_NAME}=${pair.refreshToken}`,
          'X-Forwarded-For': 'cookie-origin-test',
        },
        body: '{}',
      })

      const denied = await app.handle(sessionRequest('https://unknown.example'))
      expect(denied.status).toBe(403)
      expect(service).not.toHaveBeenCalled()

      const allowed = await app.handle(sessionRequest(FRONTEND_URL))
      expect(allowed.status).toBe(200)
      expect(service).toHaveBeenCalledWith(pair.refreshToken)
    }
  }
  finally {
    refresh.mockRestore()
    revoke.mockRestore()
  }
})

describe('Yandex OAuth completion', () => {
  const app = new Elysia().use(authRouter)
  const api = 'http://localhost/api/auth'
  const get = (path: string, headers: Record<string, string> = {}) => app.handle(new Request(`${api}${path}`, { headers }))
  const startDesktop = async (lang = 'en', ip = '10.0.0.20') => {
    const res = await app.handle(new Request(`${api}/yandex/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify({ session: 'desktop', lang }),
    }))

    return res.json() as Promise<{ sessionId: string, pollSecret: string, redirectUrl: string }>
  }
  const status = async (sessionId: string, pollSecret?: string, ip = '10.0.0.20') =>
    (await get(`/status?session_id=${sessionId}`, {
      'X-Forwarded-For': ip,
      ...(pollSecret ? { 'X-OAuth-Poll-Secret': pollSecret } : {}),
    })).json()
  const stateFrom = (url: string) => new URL(url).searchParams.get('state')!

  it('renders the native completion page and delivers cancellation and failure once', async () => {
    const exchange = spyOn(authService, 'exchangeYandexCode').mockRejectedValue(new Error('provider detail'))

    try {
      for (const [callback, expected, title] of [
        ['error=access_denied', 'cancelled', 'Sign-in cancelled'],
        ['code=test', 'failed', 'Could not continue'],
        ['', 'failed', 'Could not continue'],
      ]) {
        const { sessionId, pollSecret, redirectUrl } = await startDesktop('en', '10.0.0.21')
        const state = stateFrom(redirectUrl)
        expect(await status(sessionId, pollSecret, '10.0.0.21')).toEqual({ status: 'pending' })

        const response = await get(`/yandex/callback?state=${state}&${callback}`)
        expect(response.headers.get('Cache-Control')).toContain('no-store')
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
        const html = await response.text()
        expect(html).toContain(title)
        expect(html).toContain('insightbook://auth/yandex/return')
        expect(html).not.toContain('provider detail')

        expect(await status(sessionId, pollSecret, '10.0.0.21')).toEqual({ status: 'error', error: expected })
        expect(await status(sessionId, pollSecret, '10.0.0.21')).toEqual({ status: 'pending' })
        expect((await get(`/yandex/callback?code=test&state=${state}`)).status).toBe(400)
      }

      expect(exchange).toHaveBeenCalledTimes(1)
    }
    finally {
      exchange.mockRestore()
    }
  })

  it('rejects unknown, missing and duplicate state before exchanging the provider code', async () => {
    const exchange = spyOn(authService, 'exchangeYandexCode')

    try {
      const start = await get('/yandex?session=web', { 'X-Forwarded-For': '10.0.0.22' })
      const state = stateFrom(start.headers.get('Location')!)

      for (const query of ['', `&state=${crypto.randomUUID()}`, `&state=${state}&state=${state}`]) {
        const response = await get(`/yandex/callback?code=test${query}`)
        expect(response.status).toBe(400)
        expect(response.headers.get('Content-Type')).toContain('text/html')
      }

      expect(exchange).not.toHaveBeenCalled()
    }
    finally {
      exchange.mockRestore()
    }
  })

  it('rejects expired attempts and gives a session only to the first poller', async () => {
    const exchange = spyOn(authService, 'exchangeYandexCode')
      .mockResolvedValue(jwt.sign({ userId: 991 }, JWT_SECRET))
    const create = spyOn(authSessionService, 'create').mockResolvedValue(pair)
    const now = Date.now()
    const clock = spyOn(Date, 'now').mockReturnValue(now)

    try {
      const expired = await startDesktop('en', '10.0.0.23')
      const state = stateFrom(expired.redirectUrl)
      clock.mockReturnValue(now + 10 * 60_000 + 1)
      expect((await get(`/yandex/callback?code=test&state=${state}`)).status).toBe(400)
      expect(exchange).not.toHaveBeenCalled()

      const next = await startDesktop('en', '10.0.0.23')
      const nextState = stateFrom(next.redirectUrl)
      const callbacks = await Promise.all([
        get(`/yandex/callback?code=test&state=${nextState}`),
        get(`/yandex/callback?code=test&state=${nextState}`),
      ])
      expect(callbacks.map(response => response.status).sort()).toEqual([200, 400])
      expect(exchange).toHaveBeenCalledTimes(1)
      const results = await Promise.all([
        status(next.sessionId, next.pollSecret, '10.0.0.23'),
        status(next.sessionId, next.pollSecret, '10.0.0.23'),
      ])
      expect(results.map(result => result.status).sort()).toEqual(['pending', 'success'])
    }
    finally {
      clock.mockRestore()
      exchange.mockRestore()
      create.mockRestore()
    }
  })

  it('binds linking to the authenticated user and rejects an expired legacy link credential', async () => {
    const link = spyOn(authService, 'linkYandex').mockResolvedValue(undefined)
    const start = (token?: string) => app.handle(new Request(`${api}/yandex/link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '10.0.0.24',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ mode: 'desktop', locale: 'zh' }),
    }))

    try {
      expect((await start()).status).toBe(401)
      const response = await start(jwt.sign({ userId: 991 }, JWT_SECRET, { expiresIn: 60 }))
      expect(response.status).toBe(200)
      const { redirectUrl, sessionId, pollSecret } = await response.json()
      const state = stateFrom(redirectUrl)
      const completed = await get(`/yandex/callback?code=test&state=${state}`)
      expect(await completed.text()).toContain('Yandex ID 已绑定')
      expect(await status(sessionId, pollSecret, '10.0.0.24')).toEqual({ status: 'success', linked: true })
      expect(link).toHaveBeenCalledWith(991, 'test')
    }
    finally {
      link.mockRestore()
    }
  })
})
