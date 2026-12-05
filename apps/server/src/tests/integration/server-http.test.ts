import { expect, it } from 'bun:test'
import { Elysia } from 'elysia'
import { FRONTEND_URL } from '../../config'
import { createServer, stopServer } from '../../server'
import { cachePlugin } from '../../utils/cache'
import { getRequestId } from '../../utils/request-context'

it('applies request context, cache headers and CORS on the HTTP response', async () => {
  const app = new Elysia().use(cachePlugin).get('/catalog', ({ request }) => ({ requestId: getRequestId(request) }), { cache: 'shortPublic' })
  const server = createServer(app, { port: 0, hostname: '127.0.0.1' })
  const url = new URL('/catalog', server.url)

  try {
    const preflight = await fetch(url, {
      method: 'OPTIONS',
      headers: {
        'Origin': FRONTEND_URL,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'Authorization, X-Unknown',
      },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(FRONTEND_URL)
    expect(preflight.headers.get('Access-Control-Allow-Credentials')).toBe('true')
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toBe('Authorization')

    const requestId = 'server-http-request-1'
    const response = await fetch(url, { headers: { 'Origin': FRONTEND_URL, 'X-Request-Id': requestId } })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ requestId })
    expect(response.headers.get('X-Request-Id')).toBe(requestId)
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Cache-Control')).toContain('public')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(FRONTEND_URL)
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBe('true')
  }
  finally {
    await stopServer()
  }
})
