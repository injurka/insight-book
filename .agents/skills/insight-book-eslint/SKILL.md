---
name: insight-book-eslint
description: Разбирай эффективные правила ESLint, общие пресеты и автофикс vue-setup-order в Insight Book.
metadata:
  source: https://github.com/antfu/skills/tree/0ecc25a/skills/antfu
---

# ESLint в Insight Book

- Открой `eslint.config.ts` затронутого workspace. Общие пресеты рядом в `packages/eslint-config/vue.ts` и `packages/eslint-config/server.ts`. Сверяй API и имена правил с установленным `@antfu/eslint-config` v9 и версиями workspace.
- Для диагностики запускай `bunx --no-install eslint --print-config <путь>` из соответствующего workspace. Для проверки одного файла убери `--print-config`. Если меняешь общий пресет, проверяй его в затронутых workspace, например через `bun run --cwd apps/client lint`.
- Для порядка объявлений `<script setup>` проверь `patchedDependencies` в корневом `package.json` и пример в `apps/client/build/vue-setup-order.test.ts`. При изменении патча проверь ожидаемый автофикс и повторный прогон на том же входе.
