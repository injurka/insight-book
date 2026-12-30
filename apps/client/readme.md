# Клиент Insight Book

Клиент на Vue 3 и Vite собирается для браузера, PWA и WebView Tauri. В [руководстве по архитектуре](src/readme.md) описаны слои, публичные экспорты, владение состоянием, синхронизация и интеграция плагинов.

## Локальная работа

Команды выполняются из корня монорепозитория с установленными зависимостями Bun.

| Задача | Команда |
| --- | --- |
| Запустить клиент | `bun run dev:client` |
| Проверить граф зависимостей и границы | `bun .agents/skills/insight-book-architecture-review/scripts/inspect.ts` |
| Проверить входы кэша Turbo | `bun tools/check-turbo-inputs.ts` |
| Запустить тесты клиента | `bun run --cwd apps/client test` |
| Проверить истории UI Kit в Chromium | `bun run --cwd apps/client test:story` |
| Проверить все пакеты | `bun run lint`, `bun run typecheck`, `bun run test` |
| Собрать веб-клиент | `bun run build:client` |
| Собрать интерфейс для Tauri | `bun run build:client:tauri` |

## Браузерные проверки

Для Storybook и E2E можно указать путь к установленному Chrome в `E2E_CHROME_PATH`. По умолчанию используется Chromium от Playwright.

Для проверки офлайн-перезапуска нужен production build с service worker. В E2E Playwright запускает локальные серверы и создаёт временную базу. Чтобы не исчерпать лимит запросов авторизации на одном сервере, сценарии чтения и плагинов запускаются отдельно, как в CI.

```sh
VITE_API_URL=/ bun run --cwd apps/client build
E2E_PREVIEW=1 bun run test:e2e release-smoke.spec.ts manga-reader.spec.ts
bun run --cwd packages/plugin-reading-insights build
E2E_PREVIEW=1 bun run test:e2e plugin-remote.spec.ts
E2E_PREVIEW=1 bun run test:e2e learning-plugins.spec.ts dictionary-offline.spec.ts notebook-offline.spec.ts
```

Сборка интерфейса Tauri создаёт `dist-tauri`. Проверка системных функций, обновления, нативной навигации и упаковки требует запуска соответствующего приложения из [apps/native](../native).
