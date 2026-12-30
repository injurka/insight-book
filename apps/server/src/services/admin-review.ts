import { bookDescriptions, BookStatsSchema } from '@injurka/insight-book-contracts'
import { load } from 'cheerio'
import { eq, sql } from 'drizzle-orm'
import sharp from 'sharp'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import { bookPages, books, mangaPages } from '../db/schema'
import { catalogPluginRepository } from '../repositories/catalog-plugin.repository'
import { AppError } from '../utils/errors'
import { getBookAssetFolder } from './book-parsers/book-asset.utils'
import { storageService } from './storage.service'

async function thumbnail(key: string) {
  try {
    const file = await storageService.getFile(key)

    if (!file)
      return null

    const bytes = await sharp(file.buffer, { limitInputPixels: 40000000 }).resize({ width: 840, height: 1100, fit: 'inside', withoutEnlargement: true }).webp().toBuffer()

    return `data:image/webp;base64,${bytes.toString('base64')}`
  }
  catch { return null }
}

export async function reviewBook(id: number) {
  const book = await db.query.books.findFirst({
    where: eq(books.id, id),
    with: { stats: { columns: { description: true, difficulty: true, tags: true } } },
  })

  if (!book || (!book.isPublic && book.publicStatus !== 'pending'))
    throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

  const prefix = `books/${getBookAssetFolder(book)}/`
  const [textPages, images, [size], assets] = await Promise.all([
    db.select({ number: bookPages.pageNum, content: bookPages.content }).from(bookPages).where(eq(bookPages.bookId, id)).orderBy(bookPages.pageNum).limit(3),
    db.select({ number: mangaPages.pageNum, key: mangaPages.imageUrl }).from(mangaPages).where(eq(mangaPages.bookId, id)).orderBy(mangaPages.pageNum).limit(3),
    db.select({ bytes: sql<number>`coalesce(sum(length(cast(${bookPages.content} as blob))),0)` }).from(bookPages).where(eq(bookPages.bookId, id)),
    storageService.sizeBytes(prefix).catch(() => null),
  ])
  const pages = await Promise.all(textPages.map(async (page) => {
    const $ = load(page.content)
    $('script,style,noscript').remove()
    const src = $('img').first().attr('src') ?? ''
    const filename = src.split('/').at(-1)
    const image = filename && /^[a-f0-9]{16}\.webp$/.test(filename) ? await thumbnail(`${prefix}images/${filename}`) : null

    return { number: page.number, text: $('body').text().trim().slice(0, 3500), image }
  }))

  for (const image of images) {
    if (image.key.startsWith(prefix) && !image.key.includes('..'))
      pages.push({ number: image.number, text: '', image: await thumbnail(image.key) })
  }

  const coverUrl = book.coverUrl?.startsWith('/api/uploads/covers/') ? book.coverUrl : null

  return {
    revision: book.reviewRevision,
    title: book.title,
    author: book.author,
    language: book.language,
    series: book.series,
    seriesNumber: book.seriesNumber,
    description: bookDescriptions(book.stats?.description),
    difficulty: book.stats?.difficulty ?? '',
    tags: BookStatsSchema.shape.tags.parse(book.stats?.tags),
    publicStatus: book.isPublic ? 'public' : 'pending',
    type: book.type,
    totalPages: book.totalPages,
    bytes: assets === null ? null : assets + size.bytes,
    coverUrl,
    pages,
  }
}

async function manifest(id: string, version: string): Promise<Record<string, unknown>> {
  const file = await storageService.getFile(`plugins/${id}/${version}/manifest.json`)

  if (!file)
    throw new AppError(404, ERROR_CODES.PLUGIN.NOT_FOUND, `Не найден manifest.json для ${version}`)

  const data: unknown = JSON.parse(new TextDecoder().decode(file.buffer))

  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new AppError(400, ERROR_CODES.PLUGIN.INVALID_MANIFEST, 'Некорректный manifest.json')

  return data as Record<string, unknown>
}
function permissions(data: Record<string, unknown>) {
  const list = data.permissions

  if (Array.isArray(list))
    return list.map(item => typeof item === 'string' ? item : JSON.stringify(item))

  if (list && typeof list === 'object')
    return Object.entries(list).filter(([,v]) => v).map(([k]) => k)

  return typeof list === 'string' ? [list] : []
}
export function compareManifest(before: Record<string, unknown>, after: Record<string, unknown>) {
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((key) => {
    const a = Object.hasOwn(before, key) ? JSON.stringify(before[key]) : null
    const b = Object.hasOwn(after, key) ? JSON.stringify(after[key]) : null

    return a === b ? [] : [{ key, before: a, after: b }]
  })

  return { fields, permissions: permissions(after), previousPermissions: permissions(before) }
}
export async function reviewPlugin(id: string, version: string) {
  const release = await catalogPluginRepository.findVersion(id, version)

  if (!release)
    throw new AppError(404, ERROR_CODES.PLUGIN.NOT_FOUND, 'Plugin not found')

  const previous = (await catalogPluginRepository.findLatestApprovedVersions({ id, version })).find(p => p.id === id)
  const after = await manifest(release.id, release.version)
  const before = previous ? await manifest(previous.id, previous.version) : {}

  return { previous: previous?.version ?? null, ...compareManifest(before, after) }
}
