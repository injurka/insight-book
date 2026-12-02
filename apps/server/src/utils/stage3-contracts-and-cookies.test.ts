import { describe, expect, it, spyOn } from 'bun:test'
import { Elysia } from 'elysia'
import jwt from 'jsonwebtoken'
import { corsHeadersFor, FRONTEND_URL, JWT_SECRET } from '../config'
import { authRouter } from '../controllers/auth.controller'
import { highlightRouter } from '../controllers/highlight.controller'
import { authSessionService } from '../services/auth-session.service'
import { highlightService } from '../services/highlight.service'
import {
  buildClearRefreshCookieHeader,
  buildRefreshCookieHeader,
  getRefreshTokenFromCookie,
  REFRESH_COOKIE_NAME,
} from './auth-cookies'

describe('Stage 3: Shared Contracts, HttpOnly Refresh Cookies, CORS & CSRF', () => {
  it('emits Access-Control-Allow-Credentials only for allowlisted origins', () => {
    const trustedOrigin = FRONTEND_URL
    const trustedHeaders = corsHeadersFor(trustedOrigin)
    expect(trustedHeaders['Access-Control-Allow-Origin']).toBe(trustedOrigin)
    expect(trustedHeaders['Access-Control-Allow-Credentials']).toBe('true')
    expect(trustedHeaders['Access-Control-Allow-Headers']).toContain('X-Auth-Transport')

    const untrustedHeaders = corsHeadersFor('https://evil.example')
    expect(untrustedHeaders['Access-Control-Allow-Origin']).not.toBe('https://evil.example')
    expect(untrustedHeaders['Access-Control-Allow-Credentials']).toBeUndefined()

    const preflightHeaders = corsHeadersFor(trustedOrigin, 'authorization, cache-control, pragma, sentry-trace')
    expect(preflightHeaders['Access-Control-Allow-Headers']).toBe('authorization, cache-control, pragma, sentry-trace')
  })

  it('builds and parses HttpOnly refresh cookies cleanly with Secure flag over HTTPS and SameSite=None for cross-site', () => {
    const httpReq = new Request('http://localhost/api/auth/session/login')
    const httpsReq = new Request('https://api.insight-book.ru/api/auth/session/login', {
      headers: {
        'X-Forwarded-Proto': 'https',
        'Origin': 'https://insight-book.ru',
        'Sec-Fetch-Site': 'same-site',
      },
    })
    const crossSiteReq = new Request('https://insight-book-api.limited-dissolve.ru/api/auth/session/login', {
      headers: {
        'X-Forwarded-Proto': 'https',
        'Origin': 'https://insight-book.ru',
        'Sec-Fetch-Site': 'cross-site',
      },
    })

    const devCookie = buildRefreshCookieHeader('tok_abc+123/xyz', httpReq)
    expect(devCookie).toContain(`${REFRESH_COOKIE_NAME}=tok_abc%2B123%2Fxyz`)
    expect(devCookie).toContain('HttpOnly')
    expect(devCookie).toContain('Path=/api/auth')
    expect(devCookie).toContain('SameSite=Lax')
    expect(devCookie).not.toContain('Secure')

    const prodCookie = buildRefreshCookieHeader('tok_abc+123/xyz', httpsReq)
    expect(prodCookie).toContain('SameSite=Lax')
    expect(prodCookie).toContain('Secure')
    expect(prodCookie).not.toContain('Partitioned')

    const crossSiteCookie = buildRefreshCookieHeader('tok_abc+123/xyz', crossSiteReq)
    expect(crossSiteCookie).toContain('SameSite=None')
    expect(crossSiteCookie).toContain('Secure')
    expect(crossSiteCookie).toContain('Partitioned')

    const clearCookie = buildClearRefreshCookieHeader(httpsReq)
    expect(clearCookie).toContain('Max-Age=0')
    expect(clearCookie).toContain('SameSite=Lax')
    expect(clearCookie).toContain('Secure')

    const clearCrossSiteCookie = buildClearRefreshCookieHeader(crossSiteReq)
    expect(clearCrossSiteCookie).toContain('Max-Age=0')
    expect(clearCrossSiteCookie).toContain('SameSite=None')
    expect(clearCrossSiteCookie).toContain('Secure')
    expect(clearCrossSiteCookie).toContain('Partitioned')

    const parsed = getRefreshTokenFromCookie(new Request('https://api.insight-book.ru/api/auth/session/refresh', {
      headers: { Cookie: `foo=bar; ${REFRESH_COOKIE_NAME}=tok_abc%2B123%2Fxyz; baz=1` },
    }))
    expect(parsed).toBe('tok_abc+123/xyz')
  })

  it('blocks CSRF cookie mutations from untrusted Origins and allows trusted Origins', async () => {
    const refresh = spyOn(authSessionService, 'refresh').mockResolvedValue({
      accessToken: 'fresh-access',
      refreshToken: 'fresh-refresh-token-value-1234',
      expiresIn: 900,
    })
    const revoke = spyOn(authSessionService, 'revoke').mockResolvedValue({ success: true })

    try {
      const app = new Elysia().use(authRouter)

      // Untrusted Origin must fail with 403 before touching session service
      const evilRefresh = await app.handle(new Request('http://localhost/api/auth/session/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Origin': 'https://evil.attacker.example',
          'Cookie': `${REFRESH_COOKIE_NAME}=some-refresh-token-value-1234`,
          'X-Forwarded-For': '10.0.1.50',
        },
        body: '{}',
      }))
      expect(evilRefresh.status).toBe(403)
      expect(refresh).not.toHaveBeenCalled()

      const evilLogout = await app.handle(new Request('http://localhost/api/auth/session/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Origin': 'https://evil.attacker.example',
          'Cookie': `${REFRESH_COOKIE_NAME}=some-refresh-token-value-1234`,
          'X-Forwarded-For': '10.0.1.50',
        },
        body: '{}',
      }))
      expect(evilLogout.status).toBe(403)
      expect(revoke).not.toHaveBeenCalled()

      // Trusted Origin succeeds
      const trustedOrigin = FRONTEND_URL
      const okRefresh = await app.handle(new Request('http://localhost/api/auth/session/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Origin': trustedOrigin,
          'Cookie': `${REFRESH_COOKIE_NAME}=some-refresh-token-value-1234`,
          'X-Forwarded-For': '10.0.1.51',
        },
        body: '{}',
      }))
      expect(okRefresh.status).toBe(200)
      expect(refresh).toHaveBeenCalledWith('some-refresh-token-value-1234')
    }
    finally {
      refresh.mockRestore()
      revoke.mockRestore()
    }
  })

  it('accepts note: null on POST /api/highlights and PUT /api/highlights/:id via shared Zod v4 contract', async () => {
    const createSpy = spyOn(highlightService, 'createHighlight').mockResolvedValue({
      id: 1,
      bookId: 10,
      userId: 991,
      pageNum: 2,
      text: 'Test quote',
      note: null,
      color: 'yellow',
      startOffset: null,
      endOffset: null,
      createdAt: '2026-12-02T00:00:00.000Z',
    } as never)
    const updateSpy = spyOn(highlightService, 'updateHighlight').mockResolvedValue({
      id: 1,
      bookId: 10,
      userId: 991,
      pageNum: 2,
      text: 'Test quote',
      note: null,
      color: 'blue',
      startOffset: null,
      endOffset: null,
      createdAt: '2026-12-02T00:00:00.000Z',
    } as never)

    try {
      const app = new Elysia().use(highlightRouter)
      const token = jwt.sign({ userId: 991 }, JWT_SECRET, { expiresIn: 300 })

      const postRes = await app.handle(new Request('http://localhost/api/highlights', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          bookId: 10,
          pageNum: 2,
          text: 'Test quote',
          note: null,
          color: 'yellow',
        }),
      }))
      expect(postRes.status).toBe(200)
      expect(createSpy).toHaveBeenCalled()

      const putRes = await app.handle(new Request('http://localhost/api/highlights/1', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          note: null,
          color: 'blue',
        }),
      }))
      expect(putRes.status).toBe(200)
      expect(updateSpy).toHaveBeenCalled()
    }
    finally {
      createSpy.mockRestore()
      updateSpy.mockRestore()
    }
  })
})
