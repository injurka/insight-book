import type { MangaConfig, VolumeConfig } from '../types'

export function parseMangaConfig(content: string): MangaConfig {
  let parsed: any

  try {
    parsed = JSON.parse(content)
  }
  catch {
    throw new Error('Файл не является валидным JSON.')
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Конфиг должен быть JSON-объектом (начинаться с фигурной скобки { ... }).')
  }

  if (!Array.isArray(parsed.volumes)) {
    throw new TypeError('Отсутствует или имеет неверный формат обязательное поле "volumes". Это должен быть массив.')
  }

  const volumes: VolumeConfig[] = parsed.volumes.map((v: any, index: number) => {
    if (!v.title || typeof v.title !== 'string') {
      throw new Error(`Ошибка в томе по индексу [${index}]: отсутствует или неверный тип "title".`)
    }
    if (typeof v.start !== 'number' || typeof v.end !== 'number') {
      throw new TypeError(`Ошибка в "${v.title}": поля "start" и "end" обязательны и должны быть числами.`)
    }
    if (!Number.isSafeInteger(v.start) || !Number.isSafeInteger(v.end) || v.start < 1 || v.start > v.end) {
      throw new Error(`Ошибка в "${v.title}": значение "start" (${v.start}) не может быть больше "end" (${v.end}).`)
    }

    return {
      title: v.title,
      start: v.start,
      end: v.end,
      description: typeof v.description === 'string' ? v.description : undefined,
    }
  })

  return {
    legacy: parsed.legacy,
    url: typeof parsed.url === 'string' ? parsed.url : undefined,
    series: typeof parsed.series === 'string' ? parsed.series : undefined,
    groups: Array.isArray(parsed.groups) ? parsed.groups.filter((g: any) => typeof g === 'string') : undefined,
    volumes,
  }
}

export function bookId(url: string) {
  const { hostname, pathname, protocol } = new URL(url)
  const id = pathname.match(/^\/comic\/(\d+)\/?$/)?.[1]
  if (!id || !/^(?:www\.)?manhuagui\.com$/i.test(hostname) || !['https:', 'http:'].includes(protocol))
    throw new Error('Ожидается URL вида https://www.manhuagui.com/comic/123/')
  return id
}

export function parseCatalog(content: string): MangaConfig[] {
  const data = JSON.parse(content)
  if (!Array.isArray(data?.books) || !data.books.length)
    throw new Error('Нужен непустой массив books')
  return data.books.map((item: MangaConfig) => {
    if (!item?.url)
      throw new Error('Укажите url для каждой книги')
    bookId(item.url)
    if (item.legacy !== undefined && (!Array.isArray(item.legacy) || item.legacy.some(p => typeof p !== 'string' || !p || p.split(/[\\/]/).includes('..') || p.startsWith('/'))))
      throw new Error('В legacy нужны пути внутри downloads')
    return parseMangaConfig(JSON.stringify({ ...item, volumes: item.volumes ?? [] }))
  })
}

export function positions(input: string, count: number) {
  const selected = new Set<number>()
  for (const part of (input.trim() || `1-${count}`).split(',')) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/)
    const start = Number(m?.[1])
    const end = Number(m?.[2] ?? start)
    if (!(start >= 1 && start <= end && end <= count))
      throw new Error(`Введите номера от 1 до ${count}, например 1-3, 5`)
    for (let n = start; n <= end; n++)
      selected.add(n)
  }
  return selected
}
