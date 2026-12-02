---
name: insight-book-upgrade-deps
description: Обновляй зависимости в Bun workspaces Insight Book и проверяй overrides, патчи и совместимость клиента с плагинами.
metadata:
  source: https://github.com/antfu/skills/tree/0ecc25a/skills/antfu-upgrade-deps
---

# Обновление зависимостей Insight Book

- Определи затронутые workspace и разрешённые версии по манифестам, корневому `bun.lock` и задаче. Для major проверь официальную миграцию и ищи только затронутые API. Сохраняй остальные пакеты вне обновления.
- Перед обновлением проверь корневые `overrides` для Vue, Vue Router, Pinia и TypeScript. При обновлении `eslint-plugin-vue-setup-order` проверь, к какой версии привязан `patchedDependencies` и воспроизводит ли новая версия поведение патча.
- Vue, Vue Router, Pinia, i18n и API плагинов участвуют в Module Federation. При их обновлении сверь `shared` и `resolve.dedupe` у хоста, настройки затронутых плагинов и фактическую загрузку плагина.
- Используй Bun и проверь diff корневого lockfile. Запускай тесты, проверки типов и сборки затронутых workspace. Для общих клиентских зависимостей учитывай отдельные web- и Tauri-сборки.
