---
name: insight-book-eslint
description: "ESLint Insight Book, архитектурные границы и циклы, vue-setup-order, TS и общие пресеты. Применяй при ошибках линта, изменении проверки импортов, ESLint-конфигурации или автофиксов."
metadata:
  source: https://github.com/antfu/skills/tree/0ecc25a/skills/antfu
---

# Диагностика правил проекта

1. Определи workspace и эффективные правила конкретного файла. Открой его `eslint.config.ts` и общий пресет [Vue](../../../packages/eslint-config/vue.ts) или [сервера](../../../packages/eslint-config/server.ts). Из соответствующего workspace запусти `bunx --no-install eslint --print-config <файл>`, затем `bunx --no-install eslint <файл>`. Сверь установленные версии и область действия исключений.
2. Исправляй причину. Для `ts/no-explicit-any` сузь `unknown`, используй DTO или тип ответа. Для `complexity` проверь эффективный порог и выдели самостоятельное решение с именем и тестом. Не меняй общий порог ради одной функции. При автоматическом исправлении проверь изменение порядка инициализации и побочных эффектов.
3. Для порядка в `<script setup>` проверь [локальное правило](../../../packages/eslint-config/vue-setup-order.ts), его регистрацию и [примеры автофикса](../../../apps/client/build/vue-setup-order.test.ts). Из корня запусти `bun run --cwd apps/client test --root . build/vue-setup-order.test.ts`. Флаг `--root .` включает каталог `build`, который обычно остаётся за пределами `src`. Для нового правила проверь корректный и ошибочный примеры, сохранность комментариев и стабильность повторного исправления.

## Если нарушена граница

В [конфигурации клиента](../../../apps/client/eslint.config.ts) правило `architecture/boundaries` проверяет импорты исходника, а `architecture/graph` подключено к `src/main.ts`. Линт одного компонента может не затронуть граф.

- Проверь разбор SFC и типов в [imports.ts](../../../apps/client/build/architecture/imports.ts), направление и допустимые входы в [boundaries.ts](../../../apps/client/build/architecture/boundaries.ts), разрешение путей и циклы в [graph.ts](../../../apps/client/build/architecture/graph.ts). [ESLint-адаптер](../../../apps/client/build/architecture/eslint.ts) определяет, какие ошибки показываются на конкретном файле.
- Для соседних модулей перенеси координацию на страницу или в существующего владельца. Для приватного пути выбери узкий публичный вход. Для импорта HTTP или Dexie пройди через [репозиторий](../api-colada-expert/SKILL.md). Для обратной связи передай данные или действие через интерфейс компонента. Проверь цикл через реэкспорт.
- При изменении правил проверь парные разрешённый и запрещённый примеры, относительные и алиасные пути, `import type`, реэкспорт, динамический импорт и `.vue`. Используй тестовые исходники или временную копию. Не добавляй исключение, скрывающее реальную ошибку.
- Из корня запусти `bun .agents/skills/insight-book-architecture-review/scripts/inspect.ts` и `bun run --cwd apps/client lint`. Для общего пресета проверь остальные затронутые workspace. Проверь diff после автоисправлений.
