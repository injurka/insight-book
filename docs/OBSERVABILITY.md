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

## Сводка и мониторинг в InsightBook Admin

Панель использует защищённые маршруты `/api/admin/reports/*`. Для проверки подойдёт учётная запись с ролью `admin`. Обновите API до публикации новой версии админки. Миграция `0050_admin_insights` выполняется при запуске API и меняет ключ агрегации `token_usage`. Перед обновлением сделайте резервную копию. Остановите старые экземпляры API до миграции, поскольку их запись расхода токенов использует предыдущий уникальный индекс. При откате сервер и схему БД нужно вернуть к совместимым версиям.

- **Обзор и AI.** Даты рассчитываются в UTC. Для отчёта берутся дневные расходы, активность и текущие цены за миллион входных и выходных токенов из `pricing` в AI-конфигурации. Неизвестные цены исключаются из суммы. До миграции у расходов нет сведений о провайдере. Для пользовательских подключений используется общее имя `custom`. Расход отражает оценку использования, включая пользовательские ключи. Прогноз равен расходу с начала месяца, делённому на номер дня месяца и умноженному на число дней в месяце.
- **Ответы и кэш.** С момента обновления `ai_metrics` хранит суточные агрегаты попыток по модели, каналу и провайдеру. Повторные запросы учитываются отдельно. Ошибки разбора уже полученного ответа LLM не считаются транспортными ошибками. Доступность оценивается по последним реальным обращениям за семь дней. Проверка не расходует платные запросы. Для обычных разборов и синтеза речи экономия оценивается по средней цене вызова той же операции. Для пакетных разборов доля считается по фразам. В агрегатах нет пользовательских текстов или ключей.
- **Удержание.** В отчёт входят завершённые дни UTC в пределах стандартного окна хранения событий. D1, D7, D30 означают наличие хотя бы одного события в соответствующий день после регистрации. Сравнение функций учитывает их использование в день регистрации. Путь до SRS проверяет порядок событий за первые семь календарных дней. Обычная воронка активации в аналитике проверяет накопленные условия за всё время, поскольку у части агрегатов нет меток времени. Ручная очистка событий сокращает доступную историю.
- **Система.** Для отображения версий задайте `APP_VERSION` и `CLIENT_VERSION`. В Compose используются метки образов `V_SERVER` и `V_CLIENT`. В `ADMIN_SENTRY_ISSUES_URL` укажите HTTPS-ссылку на список ошибок проекта без секретов. Состояние задач ведётся в памяти текущего процесса. Размер основной БД рассчитывается по страницам SQLite, файлы WAL и каталог не включены. Объём локального каталога загрузок или S3-бакета кэшируется на пять минут.
- **Модерация и журнал.** `admin_audit` хранит изменения с момента обновления, включая автора и причину отказа. Причина видна администраторам. Предпросмотр показывает до трёх страниц, по 3500 символов и первому изображению на страницу. Размер отражает сохранённые текст и ресурсы книги. Для плагинов показываются отличия manifest.json от опубликованной версии и заявленные `permissions`. Отсутствие декларации не гарантирует отсутствия доступа к API.
