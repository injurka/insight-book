import { expect, it, spyOn } from 'bun:test'
import { METRICS_TOKEN } from '../../config'
import { catalogClient } from '../../db/catalog'
import { app } from '../../index'

it('returns 200 on /health, /health/live, and /health/ready without auth leaking', async () => {
  const [healthRes, liveRes, readyRes] = await Promise.all([
    app.handle(new Request('http://localhost/health')),
    app.handle(new Request('http://localhost/health/live')),
    app.handle(new Request('http://localhost/health/ready')),
  ])

  expect(healthRes.status).toBe(200)
  expect((await healthRes.json() as { status: string }).status).toBe('ok')

  expect(liveRes.status).toBe(200)
  expect((await liveRes.json() as { status: string }).status).toBe('ok')

  expect(readyRes.status).toBe(200)
  expect(await readyRes.json()).toEqual({ status: 'ok', db: 'ok', catalogDb: 'ok' })
})

it('reports degraded readiness if the catalog database is unavailable while liveness stays up', async () => {
  const query = spyOn(catalogClient, 'execute').mockRejectedValue(new Error('database unavailable'))

  try {
    const failure = await app.handle(new Request('http://localhost/health/ready'))
    expect(failure.status).toBe(503)
    expect(await failure.json()).toEqual({ status: 'degraded', db: 'ok', catalogDb: 'error' })

    const live = await app.handle(new Request('http://localhost/health/live'))
    expect(live.status).toBe(200)
  }
  finally {
    query.mockRestore()
  }
})

it('serves the Prometheus response and enforces the metrics token when configured', async () => {
  if (METRICS_TOKEN) {
    const unauthorized = await app.handle(new Request('http://localhost/metrics'))
    expect(unauthorized.status).toBe(401)
  }

  const response = await app.handle(new Request('http://localhost/metrics', {
    headers: METRICS_TOKEN ? { Authorization: `Bearer ${METRICS_TOKEN}` } : {},
  }))
  expect(response.status).toBe(200)
  expect(response.headers.get('Content-Type')).toContain('text/plain')
  expect(await response.text()).toContain('# TYPE http_requests_total counter')
})
