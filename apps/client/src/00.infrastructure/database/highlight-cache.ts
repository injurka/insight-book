import type { Highlight } from '~/01.shared/types/models'
import { advanceCacheRevision } from './cache-revision'
import { cloneForStorage, estimateValueBytes, offlineDb } from './offline-db'

function snapshot(scope: string, bookId: number, highlights: Highlight[]) {
  return {
    scope,
    bookId,
    highlights: cloneForStorage(highlights),
    sizeBytes: estimateValueBytes(highlights),
    updatedAt: Date.now(),
  }
}

/** A complete GET replaces the cached lists for this owner only. Called inside the revision check. */
export async function saveNotebook(scope: string, highlights: Highlight[]) {
  const byBook = new Map<number, Highlight[]>()

  for (const item of highlights) {
    const group = byBook.get(item.bookId) ?? []
    group.push(item)
    byBook.set(item.bookId, group)
  }

  const table = offlineDb.bookHighlights
  const previous = await table.where('scope').equals(scope).primaryKeys()

  for (const [, bookId] of previous) {
    if (!byBook.has(bookId))
      byBook.set(bookId, [])
  }

  // With no books, an empty notebook otherwise looks like a cache miss on the next launch.
  const stamp = await offlineDb.cacheRevisions.get([scope, 'highlights'])

  if (!byBook.size || stamp?.emptyNotebook)
    await offlineDb.cacheRevisions.put({ scope, domain: 'highlights', revision: stamp?.revision ?? 0, emptyNotebook: !byBook.size })

  await table.bulkPut(Array.from(byBook, ([bookId, items]) => snapshot(scope, bookId, items)))
}

export async function getNotebook(scope: string) {
  const books = await offlineDb.bookHighlights.where('scope').equals(scope).toArray()

  if (!books.length)
    return (await offlineDb.cacheRevisions.get([scope, 'highlights']))?.emptyNotebook ? [] : null

  return books.flatMap(book => book.highlights).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** Replace an acknowledged temporary ID once, without duplicating a row seen in a concurrent GET. */
export async function cacheCreatedHighlight(scope: string, created: Highlight, tempId?: number) {
  return offlineDb.transaction('rw', [offlineDb.bookHighlights, offlineDb.cacheRevisions], async () => {
    await advanceCacheRevision(scope, 'highlights')
    const book = await offlineDb.bookHighlights.get([scope, created.bookId])

    const others = (book?.highlights ?? []).filter(item => item.id !== tempId && item.id !== created.id)
    await offlineDb.bookHighlights.put(snapshot(scope, created.bookId, [created, ...others]))
  })
}

export async function commitHighlight(scope: string, id: number, patch: Partial<Highlight> | null) {
  const { bookHighlights, cacheRevisions } = offlineDb
  await offlineDb.transaction('rw', [bookHighlights, cacheRevisions], async () => {
    await advanceCacheRevision(scope, 'highlights')
    const book = patch?.bookId
      ? await bookHighlights.get([scope, patch.bookId])
      : await bookHighlights.where('scope').equals(scope).and(row => row.highlights.some(item => item.id === id)).first()

    if (!book)
      return

    const items = patch
      ? book.highlights.map(item => item.id === id ? { ...item, ...patch } : item)
      : book.highlights.filter(item => item.id !== id)
    await bookHighlights.put(snapshot(scope, book.bookId, items))
  })
}
