import type { ImportDiagnostic, ImportKind, ImportStage } from '@injurka/insight-book-contracts'

export const kinds: Record<ImportKind, string> = {
  book: 'Книга',
  manga: 'Манга',
  chapter: 'Глава из изображений',
  dictionary: 'Словарь',
  plugin: 'Плагин',
}

const stages: Record<ImportStage, string> = {
  upload: 'Приём файла',
  queued: 'Файл принят',
  queue: 'В очереди',
  archive: 'Разбор архива',
  parse: 'Обработка',
  cover: 'Обложка',
  pages: 'Запись страниц',
  database: 'Сохранение в БД',
  committed: 'Книга сохранена',
  interrupted: 'Прервано',
  expired: 'Загрузка истекла',
  cleanup: 'Повтор очистки',
  done: 'Готово',
  failed: 'Ошибка',
}

export function stageLabel(stage: string, kind: ImportKind) {
  if (stage === 'pages' && kind === 'plugin')
    return 'Запись файлов'

  if (stage === 'upload' && kind === 'book')
    return 'Запись на диск'

  return Object.hasOwn(stages, stage) ? stages[stage as ImportStage] : stage
}

export function duration(ms: number | null) {
  if (ms === null || ms < 0)
    return '—'

  if (ms < 1000)
    return `${ms} мс`

  if (ms < 60_000)
    return `${(ms / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} с`

  return `${Math.floor(ms / 60_000)} мин ${Math.floor(ms / 1000) % 60} с`
}

function between(start: number | null, end: number | null) {
  return start !== null && end !== null ? end - start : null
}

export function timings(row: ImportDiagnostic) {
  const values: [string, number | null][] = [
    ['Приём частей', between(row.started, row.uploaded)],
    ['Запись на диск', row.kind === 'book' ? between(row.started, row.queuedAt) : null],
    ['Ожидание обработчика', between(row.queuedAt, row.workerStarted)],
    [row.kind === 'manga' ? 'Разбор архива' : 'Обработка', row.parseMs],
    ['Обложка', row.coverMs],
    [row.kind === 'plugin' ? 'Сохранение файлов' : 'Сохранение страниц', row.pagesMs],
    ['Проверка страницы · макс.', row.decodeMaxMs],
    ['Запись в хранилище · среднее', row.writeMeanMs],
    [row.slowPage ? `Самая долгая запись · стр. ${row.slowPage}` : 'Самая долгая запись', row.writeMaxMs],
    ['Сохранение в БД', row.dbMs],
  ]

  return values.filter(([, ms]) => ms !== null)
}
