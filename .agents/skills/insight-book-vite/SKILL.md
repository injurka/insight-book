---
name: insight-book-vite
description: Выбирай конфиг и проверку при изменении Vite-сборки web, Tauri или админки Insight Book.
metadata:
  source: https://github.com/antfu/skills/tree/0ecc25a/skills/vite
---

# Vite-сборка Insight Book

| Цель | Конфигурация | Команда из корня |
| --- | --- | --- |
| Web-клиент | `apps/client/build/vite.config.web.ts` | `bun run build:client` |
| Web-часть Tauri | `apps/client/build/vite.config.tauri.ts` | `bun run build:client:tauri` |
| Админка | `apps/admin/build/vite.config.web.ts` | `bun run --cwd apps/admin build` |

- Web собирается с `base: '/'` или `/docs/` для Storybook и включает PWA вне Storybook. Tauri использует `base: './'`, `dist-tauri` и отключает PWA. Учитывай эти различия при изменении путей, кеширования, ассетов и переменных `VITE_*`.
- Общие изменения клиента сверяй с обоими конфигами и `apps/client/vitest.config.ts`, который расширяет web-конфиг. Для плагинов в `packages/plugin-*` используй существующий `plugin-development`.
- Для изменения Rust, нативной упаковки или WebView сначала определи целевую платформу в `apps/native/` и CI. Сборка `dist-tauri` подтверждает только сборку web-части.
