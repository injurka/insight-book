import type { Book } from '~/01.shared/types/models'
import { estimateValueBytes, offlineDb } from './offline-db'
import { clearMediaCacheForBook } from './offline-media'

/** Called inside the same transaction as the corresponding outbox revision. */
export async function cacheBookPosition(
  scope: string,
  bookId: number,
  patch: Partial<Book>,
  includeList: boolean,
) {
  const details = await offlineDb.books.get([scope, bookId])

  if (details) {
    Object.assign(details.info, patch)
    details.updatedAt = Date.now()
    details.sizeBytes = estimateValueBytes(details.info)
    await offlineDb.books.put(details)
  }

  // While paging, the outbox itself is the durable overlay for the shelf.
  // Avoid rewriting a potentially very large list on every page turn.
  if (!includeList)
    return

  const list = await offlineDb.booksList.get(scope)
  const book = list?.books.find(item => item.id === bookId)

  if (list && book) {
    Object.assign(book, patch)
    list.updatedAt = Date.now()
    list.sizeBytes = estimateValueBytes(list.books)
    await offlineDb.booksList.put(list)
  }
}

export async function purgeBook(scope: string, bookId: number, removeFromShelf: boolean) {
  const db = offlineDb
  const tables = [db.books, db.bookPages, db.bookPageDicts, db.bookTocs, db.bookHighlights, db.mediaBlobs]

  await db.transaction('rw', removeFromShelf ? [...tables, db.booksList, db.outboxMutations] : tables, async () => {
    await Promise.all([
      db.books.delete([scope, bookId]),
      db.bookPages.where('[scope+bookId]').equals([scope, bookId]).delete(),
      db.bookPageDicts.where('[scope+bookId]').equals([scope, bookId]).delete(),
      db.bookTocs.delete([scope, bookId]),
      db.bookHighlights.delete([scope, bookId]),
      db.mediaBlobs.where('[scope+bookId]').equals([scope, bookId]).delete(),
    ])

    if (!removeFromShelf)
      return

    await db.outboxMutations.where('[scope+dedupeKey]').equals([scope, `book.progress:${bookId}`]).delete()
    const list = await db.booksList.get(scope)

    if (list) {
      list.books = list.books.filter(book => book.id !== bookId)
      list.sizeBytes = estimateValueBytes(list.books)
      list.updatedAt = Date.now()
      await db.booksList.put(list)
    }
  })
  await clearMediaCacheForBook(bookId, scope)
}

// A confirmed deletion must survive an interrupted IndexedDB cleanup.
export function pendingRemovals(scope: string): number[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(`shelf_cleanup:${scope}`) || '[]')

    return Array.isArray(ids) ? ids.filter(Number.isSafeInteger) : []
  }
  catch {
    return []
  }
}

export function markRemoval(scope: string, id: number, pending: boolean) {
  const ids = new Set(pendingRemovals(scope))

  if (pending)
    ids.add(id)
  else
    ids.delete(id)

  try {
    if (ids.size)
      localStorage.setItem(`shelf_cleanup:${scope}`, JSON.stringify([...ids]))
    else
      localStorage.removeItem(`shelf_cleanup:${scope}`)
  }
  catch { /* IndexedDB is still available in some restricted contexts. */ }
}
