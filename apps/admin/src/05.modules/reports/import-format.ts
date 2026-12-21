import type { ImportDiagnostic, ImportKind, ImportStage } from '@injurka/insight-book-contracts'
import { bytes } from '~/01.shared/lib/report-format'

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
    ['В очереди', between(row.queuedAt, row.workerStarted)],
    [row.kind === 'manga' ? 'Разбор архива' : 'Обработка', row.parseMs],
    ['Обложка', row.coverMs],
    [row.kind === 'plugin' ? 'Сохранение файлов' : 'Сохранение страниц', row.pagesMs],
    ['Сохранение в БД', row.dbMs],
  ]

  const stages = values.filter((pair): pair is [string, number] => pair[1] !== null && pair[1] >= 0)
  const longest = Math.max(1, ...stages.map(([, ms]) => ms))

  return stages.map(([label, ms]) => ({ label, ms, width: 100 * ms / longest }))
}

const units: Partial<Record<ImportKind, string>> = { dictionary: 'строк', plugin: 'файлов' }

function percentage(current: number, total: number) {
  return Math.max(0, Math.min(100, Math.floor(current * 100 / total)))
}

export function importProgress({
  stage,
  received,
  size,
  kind,
  saved,
  total,
}: ImportDiagnostic) {
  if (stage === 'upload' && received !== null && size)
    return { label: `${bytes(received)} / ${bytes(size)}`, percent: percentage(received, size) }

  if (total === null)
    return { label: '—', percent: null }

  const unit = units[kind] ?? 'стр.'
  const count = saved === null ? total : `${saved} / ${total}`

  return {
    label: `${count} ${unit}`,
    percent: stage === 'pages' && saved !== null && total > 0 ? percentage(saved, total) : null,
  }
}

export function stageVariant(stage: ImportStage) {
  switch (stage) {
    case 'done': return 'success'
    case 'failed':
    case 'expired': return 'danger'
    case 'interrupted':
    case 'cleanup': return 'warning'
    default: return 'info'
  }
}
