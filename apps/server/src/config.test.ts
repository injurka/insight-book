import { expect, it } from 'bun:test'
import { corsHeadersFor, FRONTEND_URL } from './config'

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
