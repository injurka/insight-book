---
name: plugin-development
description: "Встроенные и удалённые плагины Insight Book, packages/plugin-*, plugin-api, слоты, маршруты, Module Federation и каталог. Применяй при изменении расширений или интерфейса хоста."
---

# Подключение расширения Insight Book

## Выбери способ подключения

Найди похожий пакет и проверь его `package.json`, `src/index.ts`, `vite.config.ts` и тесты. Один пакет может поддерживать оба способа загрузки.

| Что меняется | Что проверить |
| --- | --- |
| Встроенный плагин | Ленивая загрузка через [реестр](../../../apps/client/src/03.domain/plugin/built-in-plugins.ts), стабильный ID, настройки пользователя и включение по умолчанию. Проверь зависимости, алиасы в `apps/client/build/vite.config.web.ts` и `vite.config.tauri.ts`, `paths` и `include` в [tsconfig клиента](../../../apps/client/tsconfig.app.json). |
| Удалённый модуль | [Пример конфигурации](../../../packages/plugin-grammar-rules/vite.config.ts), экспорт `./Plugin`, уникальное имя remote, `remoteEntry.js`, singleton для Vue, Router, Pinia, vue-i18n и `@injurka/insight-book-plugin-api`. Сверь [загрузчик хоста](../../../apps/client/src/08.app/plugins/remote-plugins.ts). |
| Интерфейс хоста | Начни с [типов](../../../packages/plugin-api/src/types.ts). Найди действующих потребителей и реализацию в `08.app/plugins`. При добавлении возможности сохрани работу ранних версий. Обнови тестовый контекст [песочницы](../../../packages/plugin-api/src/testing) и тесты хоста. |

## Проведи сценарий через контракт

1. Экспортируй `default`, соответствующий `InsightBookPlugin`. Дай плагину стабильный kebab-case ID. Для страницы используй `pages.index` или относительный ключ. [addPluginRoutes](../../../apps/client/src/08.app/plugins/plugin-routes.ts) назначает путь `/plugin/<id>`, имя маршрута, layout и границу ошибок. Проверь ленивую загрузку компонента и отклонённый Promise.
2. Для виджета найди реальный `PluginSlot` и его параметры в шаблоне хоста. В `UIPosition` разрешены произвольные строки, поэтому одной проверки типов мало. Примеры — `library:summary` в [библиотеке](../../../apps/client/src/05.modules/library/ui/library-view.vue) и `reader:header-actions` в [читалке](../../../apps/client/src/05.modules/reader/ui/partials/reader-header.vue). Для `word-popover:actions` сверь `WordPopoverActionProps` и фильтры языков.
3. В `activate(ctx)` зарегистрируй переводы, навигацию и виджеты с устойчивыми ID, например `ctx.registerUIWidget('library:summary', 'reading-summary', SummaryWidget)`. Для данных используй `ctx.api.dictionary`, `ctx.api.reader`, `ctx.api.llm` или согласованный метод фасада. Устанавливай форму ответа из `unknown` на границе. Не импортируй клиентский стор, приватку хоста или другой плагин.
4. Обработай отсутствие `ctx.learning`, `ctx.textAnalysis`, `ctx.api.client` и `ctx.api.user.getStorageScope?.()`. Для интерактивного текста используй `ctx.textAnalysis.useSelection` и `overlay` при наличии. Для долговременной истории включи в ключ плагин и подтверждённый scope сервера и аккаунта. Без scope держи пользовательские данные в памяти и очищай их при смене сессии. Не присваивай старую историю первому вошедшему.
5. В `deactivate` освободи созданные плагином эффекты, таймеры, listeners и незавершённые операции. Сверь поведение [менеджера](../../../apps/client/src/08.app/plugins/plugin-manager.ts) при отключении и частичном сбое активации. Зарегистрированные ресурсы хоста очищает менеджер. Проверь повторную активацию и отсутствие поздней записи старого пользователя.

## Пример интеграции тренировки

Слот `library:summary` виден только при `currentView === 'reading-now'`. Если кнопка должна быть и в каталоге, найди подходящую точку расширения или согласуй её изменение. Проверь доступность функции хоста, как при [активации today](../../../packages/plugin-today/src/index.ts). [Страница плагина](../../../packages/plugin-today/src/pages/today-page.vue) использует переданный `reviewDialog`, `v-model:visible`, `plannedCards` и `recorded`. [Хост](../../../apps/client/src/08.app/plugins/learning.ts) лениво подключает [диалог](../../../apps/client/src/05.modules/srs-training/ui/dialog/srs-training-dialog.vue), который сам отправляет оценку. При обработке `recorded` не отправляй ту же оценку второй раз. Проверь пустой и непустой набор карточек.

Для полноэкранного режима, шрифтов, графики и встраивания в DOM открой [практику UI плагинов](references/immersive.md).

## Сборка и проверка

- Запусти объявленные в пакете проверки. Для примера `bun run --cwd packages/plugin-grammar-rules build`, затем `bun run --cwd apps/client typecheck`. Убедись, что пакет включён в клиентскую проверку типов. Для проверки границ см. [ревью](../insight-book-architecture-review/SKILL.md).
- Если есть `createSandboxApp`, проверь UI на тестовом контексте. Затем проверь фактическую интеграцию с хостом. Используй `bun run --cwd apps/client test plugin-manager.test.ts` и подходящий сценарий [Playwright](../insight-book-testing/SKILL.md). Проверь отключение и повторное включение, включая оставшиеся маршруты и стили.
- Для удалённой поставки сверь `manifest.json` с модулем и содержимым `dist`. В каталоге `entryUrl` указывает на `./remoteEntry.js`, необязательный `styleUrl` — на существующий CSS внутри архива. Проверь правила [приёма пакета](../../../apps/server/src/services/catalog-plugin.service.ts), включая отсутствие HTML из песочницы. Для запрошенного ZIP используй скрипт `pack` пакета или [pack-plugin](../../../tools/pack-plugin/src/index.ts). Сборка, упаковка и публикация — отдельные действия.
