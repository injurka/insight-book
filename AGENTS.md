# Insight Book

## Как выбрать проектные скиллы

Перед проектированием, изменением или ревью кода открой подходящие `SKILL.md` из [.agents/skills](.agents/skills), даже если в запросе нет имени скилла. Выбирай по затронутому поведению. Для сквозного сценария совмещай нужные строки. Подробные примеры в `references/` читай по задаче.

| Область | С чего начать |
| --- | --- |
| Клиент, страницы, функции читалки, словаря или библиотеки | [Инструкции клиента](apps/client/AGENTS.md) и [client-rules](.agents/skills/client-rules/SKILL.md) |
| Несколько приложений, общий пакет, изменение формата данных или API | [project-architecture](.agents/skills/project-architecture/SKILL.md), затем правила владельца и потребителей |
| Контроллеры, сервисы, права, транзакции, миграции | [server-architecture](.agents/skills/server-architecture/SKILL.md) |
| Кэш, синхронизация, повтор после потери связи | [insight-book-offline](.agents/skills/insight-book-offline/SKILL.md) и правила затронутой стороны |
| Дизайн-система, общий UI, тема | [insight-book-atomic-design](.agents/skills/insight-book-atomic-design/SKILL.md) |
| Плагин, его API или подключение в хосте | [plugin-development](.agents/skills/plugin-development/SKILL.md) |
| Архитектурное ревью, оценка или проектирование изменения границ | [insight-book-architecture-review](.agents/skills/insight-book-architecture-review/SKILL.md) и [критерии оценки](.agents/skills/insight-book-architecture-review/references/criteria.md) |
| ESLint, сборка или тесты | [insight-book-eslint](.agents/skills/insight-book-eslint/SKILL.md), [insight-book-vite](.agents/skills/insight-book-vite/SKILL.md) или [insight-book-testing](.agents/skills/insight-book-testing/SKILL.md) по виду проверки |

## До и после изменения

- Проверь рабочее дерево и уже подготовленные изменения. Сохрани чужие правки. Найди аналог в текущем коде, владельца правила и пользователей публичного интерфейса.
- Для изменения поведения выбери регрессионный сценарий по [руководству тестирования](.agents/skills/insight-book-testing/SKILL.md). Проверь успешный путь и значимый сбой. Для изменений между слоями сверь соответствующие строки архитектурной матрицы.
- Для кода выполни проверки проекта из [project-architecture](.agents/skills/project-architecture/SKILL.md). Для запроса только на ревью сохрани рабочее дерево без изменений. В результате отдели выполненные проверки от оставшихся рисков. Для эскиза или одного сценария оценивай применимые подходы. Полная таблица нужна при аудите всей архитектуры.
- Если переносишь точку входа, меняешь контракт или команду проверки, обнови затронутые инструкции и примеры вместе с кодом. Проверь локальные ссылки из корня через `bun .agents/skills/insight-book-architecture-review/scripts/check-links.ts`.
