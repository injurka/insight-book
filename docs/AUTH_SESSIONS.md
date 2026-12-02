# Авторизация и обновляемые сессии

Ранее `/api/auth/login`, регистрация и Яндекс выдавали один JWT на 30 дней, а refresh/access токены хранились в `localStorage`.

## Архитектура хранения токенов (Stage 3)

- **Web (`apps/client` и `apps/admin`)**:
  - `refreshToken` хранится **только в `HttpOnly; SameSite=Lax[; Secure]; Path=/api/auth` cookie** (`ib_refresh_token`) и **не возвращается** в JSON-теле ответов.
  - `accessToken` (TTL 15 минут, уникальный `jti`) хранится **только в оперативной памяти (RAM)** и никогда не записывается в `localStorage` или `sessionStorage`.
  - В `localStorage` допускается только несекретный флаг `insight_auth_active=1` для оффлайн-холодного старта и межвкладочная синхронизация через `BroadcastChannel('insight-auth-sync')`.
  - Cookie-мутации (`/api/auth/session/refresh`, `/api/auth/session/logout`, `/api/auth/session/upgrade`) защищены проверкой `Origin`/`Referer` против `ALLOWED_ORIGINS` (CSRF) и выдают `Access-Control-Allow-Credentials: true` только allowlisted-оригинам.
- **Tauri Desktop и Android (`apps/native` + `apps/client`)**:
  - Клиент передаёт заголовок `X-Auth-Transport: native`.
  - `accessToken` хранится только в RAM.
  - `refreshToken` сохраняется через команды Tauri (`auth_store_refresh_token` / `auth_load_refresh_token` / `auth_clear_refresh_token`):
    - **Desktop (macOS/Windows/Linux):** системный OS Keyring (`keyring` crate) с резервным файлом `0600` в приватной директории данных приложения при отсутствии Secret Service.
    - **Android:** `AndroidKeyStore` AES-256-GCM + приватные `SharedPreferences` в плагине `ApkInstallerPlugin.kt`.
- **Одноразовая миграция**: при первом входе после обновления `AuthSessionManager.restoreSession()` одноразово забирает старый `insight_session` / `insight_token` из `localStorage`, обменивает на новую cookie/keyring-сессию и немедленно удаляет старые ключи.

## Единые контракты API

Схемы запросов и ответов вынесены в общий workspace-пакет `@injurka/insight-book-contracts` (Zod v4):
- Сервер (`apps/server`) валидирует входящие тела напрямую через Standard Schema в Elysia.
- Клиент (`apps/client`) и админка (`apps/admin`) валидируют все входящие ответы через `applyAcl(...)` из этого же пакета.

## Жизненный цикл и ротация

- Refresh-токен — случайная непрозрачная строка (TTL 90 дней, в БД хранится только SHA-256 хеш).
- Ротация транзакционно заменяет хеш; повторное использование отозванного токена возвращает `401`.
- Перед защищённым запросом access обновляется за 30 секунд до истечения; при `401` выполняется singleflight-обновление и **ровно одна** повторная попытка (без бесконечных циклов `401`).
- В `apps/admin` выход (`logout`) синхронно очищает RAM и отзывает refresh-cookie на сервере через `POST /api/auth/session/logout`.

## Проверки

```sh
bun --cwd=packages/contracts run test
bun --cwd=apps/server run test
bun --cwd=apps/client run test
bun --cwd=apps/admin run vitest run
```
