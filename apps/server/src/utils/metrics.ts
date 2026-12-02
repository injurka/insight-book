const DURATION_BUCKETS_MS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]

const httpRequestsTotal = new Map<string, number>()
const httpDurationBuckets = new Map<number, number>(DURATION_BUCKETS_MS.map(b => [b, 0]))
let httpDurationCount = 0
let httpDurationSumMs = 0
let httpInFlight = 0

const aiRequestsTotal = new Map<string, number>()
const startedAtMs = Date.now()

export function normalizeMetricRoute(pathname: string): string {
  return pathname
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi, '/:uuid')
    .replace(/\/api\/catalog\/plugins\/files\/.*$/, '/api/catalog/plugins/files/*')
    .replace(/\/api\/books\/:id\/assets\/[^/]+$/, '/api/books/:id/assets/:file')
    .replace(/\/api\/uploads\/(covers|avatars)\/[^/]+$/, '/api/uploads/$1/:file')
    .replace(/\/api\/dictionary\/[^/]+$/, '/api/dictionary/:word')
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')
}

export function incrementInFlight(): void {
  httpInFlight += 1
}

export function decrementInFlight(): void {
  httpInFlight = Math.max(0, httpInFlight - 1)
}

export function recordHttpMetric(
  method: string,
  pathname: string,
  status: number,
  durationMs: number,
): void {
  const route = normalizeMetricRoute(pathname)
  const statusClass = `${Math.floor(status / 100)}xx`
  const key = `${method.toUpperCase()}|${route}|${statusClass}`
  httpRequestsTotal.set(key, (httpRequestsTotal.get(key) || 0) + 1)

  httpDurationCount += 1
  httpDurationSumMs += durationMs

  for (const bucket of DURATION_BUCKETS_MS) {
    if (durationMs <= bucket) {
      httpDurationBuckets.set(bucket, (httpDurationBuckets.get(bucket) || 0) + 1)
    }
  }
}

export function recordAiMetric(kind: 'llm' | 'tts' | 'stt' | 'ocr', model: string, status: 'ok' | 'error'): void {
  const key = `${kind}|${model || 'unknown'}|${status}`
  aiRequestsTotal.set(key, (aiRequestsTotal.get(key) || 0) + 1)
}

export function renderPrometheusMetrics(): string {
  const lines: string[] = []
  const mem = process.memoryUsage()

  lines.push('# HELP process_uptime_seconds Server uptime in seconds')
  lines.push('# TYPE process_uptime_seconds gauge')
  lines.push(`process_uptime_seconds ${((Date.now() - startedAtMs) / 1000).toFixed(2)}`)

  lines.push('# HELP process_resident_memory_bytes Resident set size in bytes')
  lines.push('# TYPE process_resident_memory_bytes gauge')
  lines.push(`process_resident_memory_bytes ${mem.rss}`)

  lines.push('# HELP process_heap_used_bytes Process heap used in bytes')
  lines.push('# TYPE process_heap_used_bytes gauge')
  lines.push(`process_heap_used_bytes ${mem.heapUsed}`)

  lines.push('# HELP http_requests_in_flight Current number of in-flight HTTP requests')
  lines.push('# TYPE http_requests_in_flight gauge')
  lines.push(`http_requests_in_flight ${httpInFlight}`)

  lines.push('# HELP http_requests_total Total HTTP requests handled')
  lines.push('# TYPE http_requests_total counter')

  for (const [key, count] of httpRequestsTotal.entries()) {
    const [method, route, statusClass] = key.split('|')
    lines.push(`http_requests_total{method="${escapeLabel(method)}",route="${escapeLabel(route)}",status_class="${escapeLabel(statusClass)}"} ${count}`)
  }

  lines.push('# HELP http_request_duration_ms HTTP request latency in milliseconds')
  lines.push('# TYPE http_request_duration_ms histogram')

  for (const bucket of DURATION_BUCKETS_MS) {
    lines.push(`http_request_duration_ms_bucket{le="${bucket}"} ${httpDurationBuckets.get(bucket) || 0}`)
  }

  lines.push(`http_request_duration_ms_bucket{le="+Inf"} ${httpDurationCount}`)
  lines.push(`http_request_duration_ms_sum ${httpDurationSumMs.toFixed(2)}`)
  lines.push(`http_request_duration_ms_count ${httpDurationCount}`)

  if (aiRequestsTotal.size > 0) {
    lines.push('# HELP ai_requests_total Total outbound AI provider calls')
    lines.push('# TYPE ai_requests_total counter')

    for (const [key, count] of aiRequestsTotal.entries()) {
      const [kind, model, status] = key.split('|')
      lines.push(`ai_requests_total{kind="${escapeLabel(kind)}",model="${escapeLabel(model)}",status="${escapeLabel(status)}"} ${count}`)
    }
  }

  return `${lines.join('\n')}\n`
}
