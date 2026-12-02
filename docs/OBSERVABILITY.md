# Observability: Logs, Healthchecks, Metrics & Error Tracking

## 1. Structured Server Logs (Pino)
- Production writes JSON logs to `stdout`; development formats logs with `pino-pretty`.
- Every HTTP request receives a correlation `X-Request-Id` header (reusing a valid caller `X-Request-Id` or generating a UUID).
- Slow requests (`>= HTTP_SLOW_REQUEST_MS`, default `500 ms`) and HTTP `>= 400` responses log `{ requestId, userId, method, path, status, duration_ms }`. Set `HTTP_ACCESS_LOG=all` to log all requests.
- Unhandled `5xx` errors inside `handleElysiaError` always log the full error + stack trace along with `requestId`, `userId`, `method`, and `path`.

## 2. Health & Readiness Endpoints
- `GET /health` and `GET /health/live` — lightweight liveness probe (`{ status: "ok", uptime }`).
- `GET /health/ready` — readiness probe verifying `SELECT 1` on both `insight-book.sqlite` and `catalog.sqlite`. Returns `200` when healthy or `503` when degraded.

## 3. Prometheus Metrics (`/metrics`)
- `GET /metrics` exposes Prometheus text format (`0.0.4`) metrics:
  - `http_requests_total{method,route,status_class}`
  - `http_request_duration_ms_bucket` / `_sum` / `_count`
  - `http_requests_in_flight`
  - `ai_requests_total{kind,model,status}`
  - `process_uptime_seconds`, `process_resident_memory_bytes`, `process_heap_used_bytes`
- Set `METRICS_TOKEN` in production to protect `/metrics` with `Authorization: Bearer <METRICS_TOKEN>` (scrape with Prometheus / VictoriaMetrics).

## 4. Error Tracking (Self-Hosted GlitchTip / Sentry SDK)
- Server uses `@sentry/bun` (`apps/server/src/utils/telemetry.ts`), activated when `SENTRY_DSN` is set (optional `SENTRY_ENVIRONMENT`, `APP_VERSION`).
- Client (`apps/client/src/00.plugins/sentry.ts`) and Admin (`apps/admin/src/00.plugins/sentry.ts`) attach global `app.config.errorHandler` and `window` `unhandledrejection` handlers, forwarding exceptions to `@sentry/vue` when `VITE_SENTRY_DSN` is set.
- An optional self-hosted GlitchTip stack is provided in `docker/docker-compose.observability.yml`.

## 5. Product Analytics
- The client queues selected product events and sends batches to `POST /api/activity/events`.
- Admin dashboards query `user_events` via `/api/admin/analytics/*` for event counts, funnels, and daily activity.
- `llm_logs` older than `LLM_LOGS_RETENTION_DAYS` (default `30` days) and `user_events` older than 90 days are pruned automatically by the background scheduler.
