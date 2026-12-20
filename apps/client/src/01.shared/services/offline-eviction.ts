import type { Book } from '../types/models'
import type { BookPageRecord, MediaBlobRecord } from './offline-db'
import { offlineDb } from './offline-db'
import { buildMediaCachePath, deleteMediaCachePath, getMediaCache, isCacheLostError, safeCacheMatch } from './offline-media'

export interface BookCacheStat {
  title: string
  totalPages: number
  cachedPages: number[]
  analysesCount: number
  sizeBytes: number
  imagesCount: number
  ttsCount: number
  dictPagesCount: number
}

export interface CacheStatsSummary {
  bookStats: Record<number, BookCacheStat>
  totalDictionaryWords: number
  totalSizeBytes: number
}

interface EvictableCandidate {
  table: 'analyses' | 'bookPageDicts' | 'bookPages' | 'mediaBlobs'
  primaryKey: unknown[]
  accessedAt: number
  sizeBytes: number
  mediaPath?: string
}

export function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object')
    return false

  const candidate = err as { name?: unknown, inner?: { name?: unknown } }
  const names = [candidate.name, candidate.inner?.name]

  return names.some(name => name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED')
}

async function collectEvictableCandidates(scope: string): Promise<EvictableCandidate[]> {
  const [analyses, pageDicts, pages, media] = await Promise.all([
    offlineDb.analyses.where('scope').equals(scope).toArray(),
    offlineDb.bookPageDicts.where('scope').equals(scope).toArray(),
    offlineDb.bookPages.where('scope').equals(scope).toArray(),
    offlineDb.mediaBlobs.where('scope').equals(scope).toArray(),
  ])

  const candidates: EvictableCandidate[] = []

  for (const row of analyses) {
    candidates.push({
      table: 'analyses',
      primaryKey: [row.scope, row.srcLang, row.targetLang, row.normalizedText],
      accessedAt: row.accessedAt,
      sizeBytes: row.sizeBytes,
    })
  }

  for (const row of pageDicts) {
    candidates.push({
      table: 'bookPageDicts',
      primaryKey: [row.scope, row.bookId, row.pageNum, row.targetLang],
      accessedAt: row.accessedAt,
      sizeBytes: row.sizeBytes,
    })
  }

  for (const row of pages) {
    candidates.push({
      table: 'bookPages',
      primaryKey: [row.scope, row.bookId, row.pageNum],
      accessedAt: row.accessedAt,
      sizeBytes: row.sizeBytes,
    })
  }

  for (const row of media) {
    candidates.push({
      table: 'mediaBlobs',
      primaryKey: [row.scope, row.kind, row.bookId, row.key],
      accessedAt: row.accessedAt,
      sizeBytes: row.sizeBytes,
      mediaPath: row.storedInCacheApi
        ? buildMediaCachePath(
            row.scope,
            row.kind,
            row.bookId,
            row.key,
          )
        : undefined,
    })
  }

  candidates.sort((a, b) => a.accessedAt - b.accessedAt)

  return candidates
}

async function deleteEvictedCandidate(candidate: EvictableCandidate): Promise<void> {
  if (candidate.table === 'analyses')
    await offlineDb.analyses.delete(candidate.primaryKey as [string, string, string, string])
  else if (candidate.table === 'bookPageDicts')
    await offlineDb.bookPageDicts.delete(candidate.primaryKey as [string, number, number, string])
  else if (candidate.table === 'bookPages')
    await offlineDb.bookPages.delete(candidate.primaryKey as [string, number, number])
  else
    await offlineDb.mediaBlobs.delete(candidate.primaryKey as [string, 'image' | 'cover' | 'tts', number, string])

  if (candidate.mediaPath)
    await deleteMediaCachePath(candidate.mediaPath)
}

/**
 * Evicts least-recently-used cache entries (`accessedAt` ascending) for `scope`
 * until at least `bytesToFree` bytes are reclaimed.
 */
export async function evictLruForScope(scope: string, bytesToFree: number): Promise<number> {
  if (bytesToFree <= 0)
    return 0

  const candidates = await collectEvictableCandidates(scope)
  let freed = 0

  for (const candidate of candidates) {
    if (freed >= bytesToFree)
      break

    await deleteEvictedCandidate(candidate).catch(() => {})
    freed += Math.max(candidate.sizeBytes, 1)
  }

  return freed
}

export async function getTrackedScopeBytes(scope: string): Promise<number> {
  const [analyses, pageDicts, pages, media] = await Promise.all([
    offlineDb.analyses.where('scope').equals(scope).toArray(),
    offlineDb.bookPageDicts.where('scope').equals(scope).toArray(),
    offlineDb.bookPages.where('scope').equals(scope).toArray(),
    offlineDb.mediaBlobs.where('scope').equals(scope).toArray(),
  ])

  let total = 0

  for (const row of analyses)
    total += row.sizeBytes

  for (const row of pageDicts)
    total += row.sizeBytes

  for (const row of pages)
    total += row.sizeBytes

  for (const row of media)
    total += row.sizeBytes

  return total
}

function initBookStatsMap(booksList: Book[]): Record<number, BookCacheStat> {
  const bookStats: Record<number, BookCacheStat> = {}

  for (const bookItem of booksList) {
    bookStats[bookItem.id] = {
      title: bookItem.title,
      totalPages: bookItem.totalPages || 0,
      cachedPages: [],
      analysesCount: bookItem.analysesCount || 0,
      sizeBytes: 0,
      imagesCount: 0,
      ttsCount: 0,
      dictPagesCount: 0,
    }
  }

  return bookStats
}

function recordUnindexedMediaPath(pathname: string, size: number, bookStats: Record<number, BookCacheStat>): void {
  const parts = pathname.split('/')
  const kind = parts[3]
  const bookId = Number(parts[4])
  const stat = bookStats[bookId]

  if (!stat || (kind !== 'image' && kind !== 'cover'))
    return

  stat.sizeBytes += size

  if (kind === 'image')
    stat.imagesCount++
}

async function listMediaRequests() {
  const cache = await getMediaCache()

  return await cache?.keys().catch(() => []) ?? []
}

async function collectUnindexedMediaBytes(
  scope: string,
  indexedPaths: Set<string>,
  bookStats: Record<number, BookCacheStat>,
  requests: readonly Request[],
): Promise<number> {
  const cache = await getMediaCache()

  if (!cache)
    return 0

  let extraBytes = 0

  try {
    const prefix = `/offline/${scope}/`

    for (const req of requests) {
      const pathname = decodeURIComponent(new URL(req.url).pathname)

      if (!pathname.startsWith(prefix) || indexedPaths.has(pathname))
        continue

      const res = await safeCacheMatch(cache, req)
      const size = res ? Number(res.headers.get('content-length') || 0) : 0
      extraBytes += size
      recordUnindexedMediaPath(pathname, size, bookStats)
    }
  }
  catch (err) {
    if (!isCacheLostError(err))
      console.warn('[OfflineService] Failed to inspect Cache API stats:', err)
  }

  return extraBytes
}

function sumBookSizedRows(rows: Array<{ bookId: number, sizeBytes: number }>, bookStats: Record<number, BookCacheStat>): number {
  let total = 0

  for (const row of rows) {
    total += row.sizeBytes

    if (bookStats[row.bookId])
      bookStats[row.bookId].sizeBytes += row.sizeBytes
  }

  return total
}

function availableImages(scope: string, mediaRows: MediaBlobRecord[], requests: readonly Request[]) {
  const keys = new Set<string>()
  const paths = new Set(requests.map(request => decodeURIComponent(new URL(request.url).pathname)))

  for (const row of mediaRows) {
    if (row.kind !== 'image' || row.sizeBytes <= 0)
      continue

    const exists = row.storedInCacheApi
      ? paths.has(buildMediaCachePath(
          scope,
          'image',
          row.bookId,
          row.key,
        ))
      : Boolean(row.data?.byteLength)

    if (exists)
      keys.add(`${row.bookId}:${row.key}`)
  }

  return keys
}

export interface MangaCacheRequirements {
  pages?: number[]
  images: boolean
  ocr: boolean
}

async function cachedImageKeys(scope: string, bookId: number) {
  const [images, requests] = await Promise.all([
    offlineDb.mediaBlobs.where({ scope, bookId, kind: 'image' }).toArray(),
    listMediaRequests(),
  ])

  return availableImages(scope, images, requests)
}

function mangaPageMetadata({ pageNum, payload }: BookPageRecord) {
  return [pageNum, {
    image: Boolean(payload.imageUrl),
    recognized: Boolean(payload.ocrVersion && payload.ocrBlocks),
  }] as const
}

export async function missingMangaPages(
  scope: string,
  bookId: number,
  total: number,
  requirements: MangaCacheRequirements,
) {
  const [pages, ready] = await Promise.all([
    offlineDb.bookPages.where({ scope, bookId }).toArray(),
    requirements.images ? cachedImageKeys(scope, bookId) : null,
  ])
  const metadata = new Map(pages.map(mangaPageMetadata))
  const missing: number[] = []
  const unrecognized: number[] = []

  const selected = requirements.pages ?? Array.from({ length: total }, (_, i) => i + 1)

  for (const num of selected) {
    const page = metadata.get(num) ?? { image: false, recognized: false }

    if (ready && !(page.image && ready.has(`${bookId}:${num}`)))
      missing.push(num)
    else if (requirements.ocr && !page.recognized)
      unrecognized.push(num)
  }

  return { missing, unrecognized }
}

function sumPageAndDictRows(
  images: Set<string>,
  pages: BookPageRecord[],
  pageDicts: Array<{ bookId: number, sizeBytes: number }>,
  bookStats: Record<number, BookCacheStat>,
): number {
  let total = 0

  for (const row of pages) {
    total += row.sizeBytes
    const stat = bookStats[row.bookId]

    if (stat) {
      stat.sizeBytes += row.sizeBytes

      if (row.payload.type === 'manga' && (!row.payload.imageUrl || !images.has(`${row.bookId}:${row.pageNum}`)))
        continue

      if (!stat.cachedPages.includes(row.pageNum))
        stat.cachedPages.push(row.pageNum)
    }
  }

  for (const row of pageDicts) {
    total += row.sizeBytes
    const stat = bookStats[row.bookId]

    if (stat) {
      stat.sizeBytes += row.sizeBytes
      stat.dictPagesCount++
    }
  }

  return total
}

function sumIndexedMediaRows(mediaRows: Array<{ scope: string, kind: 'image' | 'cover' | 'tts', bookId: number, key: string, sizeBytes: number }>, indexedMediaPaths: Set<string>, bookStats: Record<number, BookCacheStat>): number {
  let total = 0

  for (const row of mediaRows) {
    total += row.sizeBytes
    indexedMediaPaths.add(buildMediaCachePath(
      row.scope,
      row.kind,
      row.bookId,
      row.key,
    ))
    const stat = bookStats[row.bookId]

    if (!stat)
      continue

    stat.sizeBytes += row.sizeBytes

    if (row.kind === 'image')
      stat.imagesCount++
    else if (row.kind === 'tts')
      stat.ttsCount++
  }

  return total
}

/**
 * Computes per-book and global cache statistics via indexed Dexie queries
 * and one Cache Storage key scan to detect evicted images.
 */
export async function collectScopeCacheStats(scope: string): Promise<CacheStatsSummary> {
  const [
    booksListRow,
    books,
    pages,
    pageDicts,
    tocs,
    highlights,
    analyses,
    dictSnapshots,
    dictWords,
    dictPages,
    decksRow,
    mediaRows,
  ] = await Promise.all([
    offlineDb.booksList.get(scope),
    offlineDb.books.where('scope').equals(scope).toArray(),
    offlineDb.bookPages.where('scope').equals(scope).toArray(),
    offlineDb.bookPageDicts.where('scope').equals(scope).toArray(),
    offlineDb.bookTocs.where('scope').equals(scope).toArray(),
    offlineDb.bookHighlights.where('scope').equals(scope).toArray(),
    offlineDb.analyses.where('scope').equals(scope).toArray(),
    offlineDb.dictionarySnapshots.where('scope').equals(scope).toArray(),
    offlineDb.dictionaryWords.where('scope').equals(scope).toArray(),
    offlineDb.dictionaryPages.where('scope').equals(scope).toArray(),
    offlineDb.decks.where('scope').equals(scope).toArray(),
    offlineDb.mediaBlobs.where('scope').equals(scope).toArray(),
  ])

  const requests = await listMediaRequests()
  const images = availableImages(scope, mediaRows, requests)
  const storedMedia = mediaRows.filter(row => row.kind !== 'image' || images.has(`${row.bookId}:${row.key}`))
  const bookStats = initBookStatsMap(booksListRow?.books || [])
  const indexedMediaPaths = new Set<string>()
  const extraRowsBytes = [...analyses, ...dictSnapshots, ...dictWords, ...dictPages].reduce((sum, row) => sum + row.sizeBytes, 0)

  const totalSize = (booksListRow?.sizeBytes || 0)
    + decksRow.reduce((sum, row) => sum + row.sizeBytes, 0)
    + sumBookSizedRows([...books, ...tocs, ...highlights], bookStats)
    + sumPageAndDictRows(
      images,
      pages,
      pageDicts,
      bookStats,
    )
    + extraRowsBytes
    + sumIndexedMediaRows(storedMedia, indexedMediaPaths, bookStats)
    + await collectUnindexedMediaBytes(
      scope,
      indexedMediaPaths,
      bookStats,
      requests,
    )

  for (const stat of Object.values(bookStats))
    stat.cachedPages.sort((a, b) => a - b)

  const snapshotWordCount = dictSnapshots.reduce((sum, snap) => sum + snap.words.length, 0)
  const totalDictionaryWords = Math.max(snapshotWordCount, dictWords.length)

  return {
    bookStats,
    totalDictionaryWords,
    totalSizeBytes: totalSize,
  }
}
