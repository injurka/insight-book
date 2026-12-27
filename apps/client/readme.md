# Клиент Insight Book

Клиент на Vue 3 и Vite собирается для браузера, PWA и WebView Tauri. В [руководстве по архитектуре](src/readme.md) описаны слои, публичные экспорты, владение состоянием, синхронизация и интеграция плагинов.

## Локальная работа

Команды выполняются из корня монорепозитория с установленными зависимостями Bun.

| Задача | Команда |
| --- | --- |
| Запустить клиент | `bun run dev:client` |
| Проверить архитектуру | `bun run --cwd apps/client test architecture.test` |
| Запустить тесты клиента | `bun run --cwd apps/client test` |
| Проверить все пакеты | `bun run lint`, `bun run typecheck`, `bun run test` |
| Собрать веб-клиент | `bun run build:client` |
| Собрать интерфейс для Tauri | `bun run build:client:tauri` |

## Браузерные проверки

Для проверки офлайн-перезапуска нужен production build с service worker. Playwright запускает локальные серверы и создаёт временную базу. Для установленного Chrome можно указать путь в `E2E_CHROME_PATH`. Чтобы не исчерпать лимит запросов авторизации на одном сервере, сценарии чтения и плагинов запускаются отдельно, как в CI.

```sh
VITE_API_URL=/ bun run --cwd apps/client build
E2E_PREVIEW=1 bun run test:e2e release-smoke.spec.ts manga-reader.spec.ts
E2E_PREVIEW=1 bun run test:e2e learning-plugins.spec.ts
```

Сборка интерфейса Tauri создаёт `dist-tauri`. Проверка системных функций, обновления, нативной навигации и упаковки требует запуска соответствующего приложения из [apps/native](../native).
