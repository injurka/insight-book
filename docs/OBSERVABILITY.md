# Logs and product analytics

## Server logs

Pino writes structured JSON to stdout in production. In development, it formats
the same logs with `pino-pretty`. Set `LOG_LEVEL` to change the minimum log level.

HTTP requests that fail or take more than 500 ms are logged at the default
production level. Fast successful requests are logged at DEBUG. Set
`HTTP_ACCESS_LOG=all` to include all requests or change
`HTTP_SLOW_REQUEST_MS` to adjust the threshold.

## Product analytics

The client queues selected product events and sends batches to
`POST /api/activity/events`. The API validates the events and stores them in
`user_events`. Admin dashboards query the application database via
`/api/admin/analytics/*` for event counts, funnels, and daily activity.
