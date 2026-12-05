import { expect, it } from 'bun:test'
import { FRONTEND_URL } from '../config'
import { assertTrustedCookieOrigin, buildClearRefreshCookieHeader, buildRefreshCookieHeader, getRefreshTokenFromCookie, REFRESH_COOKIE_NAME } from './auth-cookies'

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

it.each(['other=token', `${REFRESH_COOKIE_NAME}=`, `${REFRESH_COOKIE_NAME}=%ZZ`])('ignores a missing or invalid refresh cookie', (cookie) => {
  const request = new Request('https://api.example', { headers: { Cookie: cookie } })
  expect(getRefreshTokenFromCookie(request)).toBeNull()
})

it('uses the Referer origin when a browser request omits Origin', () => {
  const trusted = new Request('https://api.example', { headers: { Referer: new URL('/profile', FRONTEND_URL).href } })
  const untrusted = new Request('https://api.example', { headers: { Referer: 'https://unknown.example/profile' } })
  const invalid = new Request('https://api.example', { headers: { Referer: 'invalid' } })

  expect(() => assertTrustedCookieOrigin(trusted)).not.toThrow()
  expect(() => assertTrustedCookieOrigin(untrusted)).toThrow('Untrusted origin')
  expect(() => assertTrustedCookieOrigin(invalid)).toThrow('Untrusted origin')
})
