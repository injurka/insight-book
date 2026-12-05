import { expect, it } from 'bun:test'
import { Elysia } from 'elysia'
import jwt from 'jsonwebtoken'
import { JWT_SECRET } from '../config'
import { getRequestUserId, optionalAuthPlugin, verifyAccessToken } from './auth'
import { handleElysiaError } from './errors'

it('accepts signed access tokens with a positive integer user ID', () => {
  expect(verifyAccessToken(jwt.sign({ userId: 42 }, JWT_SECRET))).toBe(42)
  expect(verifyAccessToken(jwt.sign({ userId: '42' }, JWT_SECRET))).toBeNull()
  expect(verifyAccessToken(jwt.sign({ userId: 0 }, JWT_SECRET))).toBeNull()
  expect(verifyAccessToken(jwt.sign({ userId: 42 }, JWT_SECRET, { expiresIn: -1 }))).toBeNull()
  expect(verifyAccessToken('invalid')).toBeNull()
})

it('allows anonymous access on public routes and enforces authentication on opt-in routes', async () => {
  const app = new Elysia().onError(handleElysiaError).use(optionalAuthPlugin).get('/catalog', ({ userId }) => ({ userId })).get('/account', ({ userId }) => ({ userId }), { requireAuth: true })

  const publicResponse = await app.handle(new Request('http://localhost/catalog'))
  expect(publicResponse.status).toBe(200)
  expect(await publicResponse.json()).toEqual({ userId: null })

  const anonymous = await app.handle(new Request('http://localhost/account'))
  expect(anonymous.status).toBe(401)

  const request = new Request('http://localhost/account', {
    headers: { Authorization: `Bearer ${jwt.sign({ userId: 42 }, JWT_SECRET)}` },
  })
  const authenticated = await app.handle(request)
  expect(authenticated.status).toBe(200)
  expect(await authenticated.json()).toEqual({ userId: 42 })
  expect(getRequestUserId(request)).toBe(42)
})
