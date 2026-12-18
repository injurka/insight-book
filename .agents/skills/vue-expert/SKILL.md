---
name: vue-expert
description: "Insight Book client: Vue 3 + Vite, Composition API, Pinia."
---

# Vue 3 Development

## Правила
1. Всегда используй `<script setup lang="ts">` и Composition API.
2. **Роутинг:** В отличие от Nuxt, здесь нет файлового роутинга. Если ты создаешь новую страницу в `src/pages`, ты ОБЯЗАТЕЛЬНО должен импортировать её и добавить маршрут в файл `src/router/index.ts` (или где лежит конфигурация `vue-router`).
3. **Состояние:** Используй Pinia.
4. **Среда:** Проект собирается через Vite. Не используй Nuxt-специфичные функции (например, `useFetch` или `useAsyncData`).
5. **Структура доменных типов:**
   - Не объявляй доменные типы и интерфейсы инлайн внутри `.vue` компонентов или composables, если они описывают структуру данных модуля/фичи.
   - Выноси их в отдельную папку `model/` на уровне модуля или фичи:
     - `.../<module-or-feature>/model/types.ts` — объявление интерфейсов и типов.
     - `.../<module-or-feature>/model/index.ts` — реэкспорт типов (`export * from './types'`).
     - `.../<module-or-feature>/index.ts` — при необходимости реэкспорт модели наружу (`export * from './model'`).

6. **Объявление Props:**
   - Запрещено объявлять пропсы инлайн прямо внутри `defineProps<{ ... }>()`.
   - Всегда выделяй пропсы в отдельный интерфейс `interface Props` над вызовом `defineProps`:
     ```ts
     interface Props {
       title: string
       count?: number
     }

     const props = defineProps<Props>()
     ```
7. **Ссылки на элементы/компоненты (Template Refs):**
   - Для обращения к HTML-элементам или дочерним компонентам в шаблоне используй функцию `useTemplateRef` вместо обычного `ref`.
   ```ts
   // В шаблоне: <input ref="inputRef" />
   const inputEl = useTemplateRef<HTMLInputElement>('inputRef')
   ```

8. **UI Kit компоненты:**
   - Все компоненты из `02.kit` импортируются и реэкспортируются через точку входа `./ui` соответствующего элемента (например, `import { KitReloadPrompt } from './organisms/kit-reload-prompt/ui'`).

## Работа с документацией (MCP)
- Если ты сомневаешься в синтаксисе Vue 3, Pinia или Vue Router, **не выдумывай код!** Сначала вызови инструменты из MCP-сервера `vue-docs` (например, `vue_api_lookup` или `pinia_docs_search`), прочитай официальный ответ, и только потом пиши реализацию.
- Для поиска готовых композитных функций (composables) всегда сначала ищи их в документации VueUse через этот же MCP-сервер.
- **Версии и статусы** проверяй по npm (`npm view <pkg> dist-tags`, `npm view <pkg> time --json`) и официальным `llms-full.txt`/CHANGELOG: MCP и сайт документации описывают последний опубликованный стабильный релиз и могут отставать от npm на мажор. Не называй RC или экспериментальное стабильным: Vapor Mode — RC, `<Suspense>` — экспериментален, file-based routing уже в ядре vue-router 5, Pinia 4 — ESM-only, Vite 8 — на Rolldown, TypeScript 7 — нативный компилятор.
