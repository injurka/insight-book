# Перенос данных и удаление переходного кода

## Выполненная очистка

- Удалён одноразовый скрипт `migrate-book-images.ts` и команда `books:migrate-images` (`book-asset.utils.ts` сохранён для импорта и чтения книг).
- Удалён одноразовый скрипт `migrate-to-libsql.ts`.
- Удалено переходное auth-легаси на клиенте, админке и сервере: `acceptLegacyToken`, чтение/очистка `insight_token` / `insight_session` / `admin_token` / `admin_user`, клиентский fallback на `/api/auth/login` / `/api/auth/register` / `/api/auth/session/upgrade`, а также query-параметр `linkToken` в `GET /api/auth/yandex`. Серверные `/api/auth/login` и `/api/auth/session/upgrade` сохранены для `tools/quickshell-bar` и E2E-тестов.
- Удалены реэкспорты синхронизации книг в `library.store.ts`, старый ключ `global-enabled-plugins`, не-scoped ключ прокрутки `insight_scroll_<bookId>_<pageNum>`, старый формат ключа TTS `<bookId>_<text>`, одноразовая миграция `offline-legacy-migration.ts` из `localforage`, резервный тариф `pro` в админке и глобальный fallback без `pluginId` в `@injurka/insight-book-plugin-api`.

## Оставшаяся совместимость с данными в БД

| Код | Условие удаления |
| --- | --- |
| [Старые ключи `pinyin` и `translation`](../packages/contracts/src/analysis.ts) | Перенести сохранённые результаты в `llm_cache` и `highlights.analysisData`, затем убрать алиасы. |
| [Старый формат лексической статистики](../apps/client/src/05.modules/book-info/composables/use-book-lexical-stats.ts) | Пересчитать статистику старых книг или конвертировать `topWords` в БД. |
| [API словаря без языка](../apps/server/src/repositories/dictionary.repository.ts) | Сделать язык обязательным в контрактах и всех клиентах/плагинах, если это потребуется. |

## Восстановление резервной копии

Перед запуском `bun run --cwd apps/server dump:seed` остановите API. По умолчанию команда выбирает последний дамп с корректным `manifest.json` и всеми файлами из его списка. Старую копию без манифеста можно восстановить по явно указанному пути после ручной проверки её состава.
