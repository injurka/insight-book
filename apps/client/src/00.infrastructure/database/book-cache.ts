import type { Book, Highlight, TocItem } from '~/01.shared/types/models'
import { getCacheScope, runWithQuotaRecovery, safeRead } from './cache-context'
import { cacheBookPosition, purgeBook, setCachedBookLanguage } from './offline-book'
import { cloneForStorage, estimateValueBytes, offlineDb } from './offline-db'

export const bookCache = {
  async patchBook(bookId: number, patch: Partial<Book>) {
    const scope = getCacheScope()

    if (!scope)
      return

    const changes = cloneForStorage(patch)
    delete changes.localCoverUrl
    await offlineDb.transaction(
      'rw',
      offlineDb.books,
      offlineDb.booksList,
      async () => {
        await cacheBookPosition(
          scope,
          bookId,
          changes,
          true,
        )
      },
    )
  },

  async saveBookInfo(bookId: number, info: Book) {
    const scope = getCacheScope()

    if (!scope)
      return

    if (info.language) {
      const old = await offlineDb.books.get([scope, bookId])
      const previous = old?.info.language ?? (await offlineDb.booksList.get(scope))?.books.find(book => book.id === bookId)?.language

      if (previous && previous !== info.language)
        await setCachedBookLanguage(scope, bookId, info.language)
    }

    const cloned = cloneForStorage(info)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    await runWithQuotaRecovery(scope, sizeBytes, () => offlineDb.books.put({
      scope,
      bookId,
      info: cloned,
      sizeBytes,
      updatedAt: now,
      accessedAt: now,
    }))
  },

  async getBookInfo(bookId: number): Promise<Book | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const row = await safeRead(() => offlineDb.books.get([scope, bookId]), () => offlineDb.books.delete([scope, bookId]))

    return row?.info ?? null
  },

  async saveBooksList(books: Book[]) {
    const scope = getCacheScope()

    if (!scope)
      return

    const previous = new Map((await offlineDb.booksList.get(scope))?.books.map(book => [book.id, book.language]))

    for (const book of books) {
      if (book.language && previous.get(book.id) && previous.get(book.id) !== book.language)
        await setCachedBookLanguage(scope, book.id, book.language)
    }

    const cloned = cloneForStorage(books)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    await runWithQuotaRecovery(scope, sizeBytes, () => offlineDb.booksList.put({ scope, books: cloned, sizeBytes, updatedAt: now }))
  },

  async getBooksList(): Promise<Book[] | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const row = await safeRead(() => offlineDb.booksList.get(scope), () => offlineDb.booksList.delete(scope))

    return row?.books ?? null
  },

  async saveToc(bookId: number, toc: TocItem[]) {
    const scope = getCacheScope()

    if (!scope)
      return

    const cloned = cloneForStorage(toc)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    await runWithQuotaRecovery(scope, sizeBytes, () => offlineDb.bookTocs.put({
      scope,
      bookId,
      toc: cloned,
      sizeBytes,
      updatedAt: now,
    }))
  },

  async getToc(bookId: number): Promise<TocItem[] | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const row = await safeRead(() => offlineDb.bookTocs.get([scope, bookId]), () => offlineDb.bookTocs.delete([scope, bookId]))

    return row?.toc ?? null
  },

  async saveHighlights(bookId: number, highlights: Highlight[], scope = getCacheScope()) {
    if (!scope)
      return

    const cloned = cloneForStorage(highlights)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    await runWithQuotaRecovery(scope, sizeBytes, () => offlineDb.bookHighlights.put({
      scope,
      bookId,
      highlights: cloned,
      sizeBytes,
      updatedAt: now,
    }))
  },

  async getHighlights(bookId: number, scope = getCacheScope()): Promise<Highlight[] | null> {
    if (!scope)
      return null

    const row = await safeRead(() => offlineDb.bookHighlights.get([scope, bookId]), () => offlineDb.bookHighlights.delete([scope, bookId]))

    return row?.highlights ?? null
  },

  async removeFromShelf(scope: string, bookId: number) {
    await purgeBook(scope, bookId, true)
  },

  async clearBookCache(bookId: number): Promise<void> {
    const scope = getCacheScope()

    if (scope)
      await purgeBook(scope, bookId, false)
  },
}
