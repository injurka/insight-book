import { expect, it } from 'bun:test'
import { FRONTEND_URL } from '../config'
import { withCors } from './cors'

it('adds credentialed CORS headers while preserving the original response', async () => {
  const original = new Response('created', { status: 201, headers: { 'X-Test-Header': 'preserved' } })

  const response = withCors(original, FRONTEND_URL, 'Authorization, X-Unknown')

  expect(response.status).toBe(201)
  expect(await response.text()).toBe('created')
  expect(response.headers.get('X-Test-Header')).toBe('preserved')
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe(FRONTEND_URL)
  expect(response.headers.get('Access-Control-Allow-Credentials')).toBe('true')
  expect(response.headers.get('Access-Control-Allow-Headers')).toBe('Authorization')
  expect(original.headers.get('Access-Control-Allow-Origin')).toBeNull()
})

it('preserves empty responses and omits credentials for unknown origins', () => {
  const response = withCors(new Response(null, { status: 204 }), 'https://unknown.example')

  expect(response.status).toBe(204)
  expect(response.body).toBeNull()
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe(FRONTEND_URL)
  expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull()
})
