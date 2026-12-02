---
name: insight-book-testing
description: Выбирай и запускай проверки Insight Book при написании тестов или разборе сбоя Vitest, Storybook, Bun test либо Playwright.
metadata:
  source: https://github.com/antfu/skills/tree/0ecc25a/skills/vitest
---

# Тесты Insight Book

- Клиентские unit-тесты лежат рядом с кодом. Из корня репозитория запусти `bun run --cwd apps/client test <имя-файла>` для одного теста или `bun run --cwd apps/client test` для всего проекта `unit`. Его окружение `happy-dom` задано в `apps/client/vitest.config.ts`.
- Для интеракций в Storybook запусти `bun run --cwd apps/client test:story`. Он запускает отдельный проект Vitest в Chromium. Если нужен один сценарий, добавь фильтр по файлу истории.
- Для серверных тестов используй `bun run --cwd apps/server test`. Сервер запускает `bun test src`. Для одного файла выполни `bun test <относительный-путь>` из `apps/server/`.
- Для проверки браузерного потока запусти `bun run test:e2e <имя-файла>` из корня. `e2e/playwright.config.ts` поднимает отдельные API и клиент и создаёт временные SQLite-файлы. Если тесты падают уже на старте сервера, проверь миграции и готовность API по выводу `webServer`.
