import { expect, it } from 'bun:test'
import {
  decrementInFlight,
  incrementInFlight,
  normalizeMetricRoute,
  recordAiMetric,
  recordHttpMetric,
  renderPrometheusMetrics,
} from './metrics'

it.each([
  ['/api/books/42/page/7', '/api/books/:id/page/:id'],
  ['/api/books/42/assets/0123456789abcdef.webp', '/api/books/:id/assets/:file'],
  ['/api/uploads/covers/abc_cover.webp', '/api/uploads/covers/:file'],
  ['/api/catalog/plugins/files/my-plugin/1.0.0/remoteEntry.js', '/api/catalog/plugins/files/*'],
  ['/api/dictionary/anything', '/api/dictionary/:word'],
  ['/api/test/ae9d1727-c17a-45b4-b97f-61286ccbbbd2', '/api/test/:uuid'],
])('normalizes %s to %s', (path, expected) => {
  expect(normalizeMetricRoute(path)).toBe(expected)
})

function sample(metrics: string, name: string) {
  const prefix = `${name} `
  const line = metrics.split('\n').find(line => line.startsWith(prefix))

  return line ? Number(line.slice(prefix.length)) : 0
}

it('records counter increments and cumulative duration buckets in Prometheus format', () => {
  const before = renderPrometheusMetrics()
  recordHttpMetric(
    'get',
    '/api/books/12/metrics-fixture',
    200,
    14.2,
  )
  recordHttpMetric(
    'GET',
    '/api/books/99/metrics-fixture',
    201,
    30,
  )
  recordAiMetric('llm', 'test-model', 'ok')
  const after = renderPrometheusMetrics()

  const count = 'http_requests_total{method="GET",route="/api/books/:id/metrics-fixture",status_class="2xx"}'
  const aiCount = 'ai_requests_total{kind="llm",model="test-model",status="ok"}'
  expect(sample(after, count) - sample(before, count)).toBe(2)
  expect(sample(after, aiCount) - sample(before, aiCount)).toBe(1)
  expect(sample(after, 'http_request_duration_ms_count') - sample(before, 'http_request_duration_ms_count')).toBe(2)
  expect(sample(after, 'http_request_duration_ms_sum') - sample(before, 'http_request_duration_ms_sum')).toBeCloseTo(44.2)
  expect(sample(after, 'http_request_duration_ms_bucket{le="10"}') - sample(before, 'http_request_duration_ms_bucket{le="10"}')).toBe(0)
  expect(sample(after, 'http_request_duration_ms_bucket{le="25"}') - sample(before, 'http_request_duration_ms_bucket{le="25"}')).toBe(1)
  expect(sample(after, 'http_request_duration_ms_bucket{le="+Inf"}') - sample(before, 'http_request_duration_ms_bucket{le="+Inf"}')).toBe(2)
  expect(after).toContain('# TYPE process_uptime_seconds gauge')
})

it('tracks active requests and restores the previous count when they finish', () => {
  const metric = 'http_requests_in_flight'
  const before = sample(renderPrometheusMetrics(), metric)
  incrementInFlight()

  try {
    expect(sample(renderPrometheusMetrics(), metric)).toBe(before + 1)
  }
  finally {
    decrementInFlight()
  }

  expect(sample(renderPrometheusMetrics(), metric)).toBe(before)
})
