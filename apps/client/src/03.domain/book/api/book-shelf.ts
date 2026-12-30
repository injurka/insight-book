import type { UpdateStatsDto } from '@injurka/insight-book-contracts'
import type { BookShelf } from '../contract'
import type { Book, BookUpdate, UploadProgress } from '~/01.shared/types/models'
import type { ApiRequestOptions } from '~/01.shared/types/requests'
import { BookMetadataSuggestionSchema, BookSentenceCoverageSchema, UpdateStatsResponseSchema } from '@injurka/insight-book-contracts'
import { z } from 'zod'
import { markRemoval, pendingRemovals, setCachedBookLanguage } from '~/00.infrastructure/database/offline-book'
import { getCacheScope, offlineService } from '~/00.infrastructure/database/offline.service'
import { api } from '~/00.infrastructure/http/api.service'
import { outboxService } from '~/00.infrastructure/outbox/outbox.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { getAuthContext } from '~/01.shared/lib/auth-context'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { BookSchema, PublicBooksResponseSchema } from '~/01.shared/types/schemas/book.schema'

function isProgressOnlyBookUpdate(data: Partial<Book>): boolean {
  const keys = Object.keys(data)

  return keys.length > 0 && keys.every(key => key === 'currentPage' || key === 'lastReadPosition' || key === 'updatedAt')
}

async function overlayPendingProgress(books: Book[]) {
  const pages = await outboxService.pendingBookPages().catch(() => null)

  if (!pages?.size)
    return

  for (const book of books)
    book.currentPage = pages.get(book.id) ?? book.currentPage
}

async function loadCachedShelf(error: unknown) {
  const cached = await offlineService.getBooksList()

  if (!cached)
    throw error

  const books = applyAcl(z.array(BookSchema), cached, 'book.list() [offline]')
  await overlayPendingProgress(books)

  return books
}

export class BookShelfRepository implements BookShelf {
  private readonly removedAt = new Map<string, number>()
  private shelfRevision = 0

  private async retryCleanup(scope: string | null) {
    if (!scope)
      return

    for (const id of pendingRemovals(scope)) {
      await this.cleanup(scope, id)
    }
  }

  private async cleanup(scope: string, id: number) {
    try {
      await offlineService.removeFromShelf(scope, id)
      markRemoval(scope, id, false)
      await outboxService.refreshPendingCount()
    }
    catch (error) {
      console.warn('[Library] Local cleanup deferred', error)
    }
  }

  async queueProgress(id: number, page: number) {
    if (!getCacheScope())
      throw new Error('No local storage scope')

    await outboxService.enqueueBookProgress(id, { currentPage: page })
  }

  async flushProgress() {
    await outboxService.flush()
  }

  async list(signal?: AbortSignal): Promise<Book[]> {
    const currentSession = captureQueryScope()
    const auth = getAuthContext()
    const scope = offlineService.getCacheScope()
    const stale = () => signal?.aborted || !currentSession() || scope !== offlineService.getCacheScope()
    const revision = this.shelfRevision

    if (auth.userId === null && !auth.isSingleMode)
      return []

    await this.retryCleanup(scope)

    if (stale())
      return []

    const visible = (books: Book[]) => {
      const removed = new Set(scope ? pendingRemovals(scope) : [])

      return books.filter(book => !removed.has(book.id) && (this.removedAt.get(`${scope}:${book.id}`) ?? 0) <= revision)
    }

    try {
      const raw = await api.books.list(signal)

      const data = applyAcl(z.array(BookSchema), raw, 'book.list()')
      await overlayPendingProgress(data)

      if (stale())
        return []

      const books = visible(data)
      await offlineService.saveBooksList(books).catch(() => {})

      return stale() ? [] : visible(books)
    }
    catch (error) {
      if (!canUseOfflineFallback(error))
        throw error

      if (stale())
        return []

      const books = await loadCachedShelf(error)

      return stale() ? [] : visible(books)
    }
  }

  async getPublic(query: string, options?: ApiRequestOptions) {
    const raw = await api.books.getPublic(query, options)

    return applyAcl(PublicBooksResponseSchema, raw, 'book.getPublic()')
  }

  async getSentenceCoverage(id: number, signal?: AbortSignal) {
    const raw = await api.books.getSentenceCoverage(id, signal)

    return applyAcl(BookSentenceCoverageSchema, raw, `book.getSentenceCoverage(${id})`)
  }

  private async cleanupPending(scope: string | null, id: number) {
    if (!scope || !pendingRemovals(scope).includes(id))
      return false

    await this.cleanup(scope, id)

    return pendingRemovals(scope).includes(id)
  }

  async getInfo(id: number, options?: ApiRequestOptions): Promise<Book | null> {
    const scope = offlineService.getCacheScope()
    const revision = this.shelfRevision
    const currentSession = captureQueryScope()
    const stale = () => !currentSession() || scope !== offlineService.getCacheScope()
      || (this.removedAt.get(`${scope}:${id}`) ?? 0) > revision || options?.signal?.aborted

    if (await this.cleanupPending(scope, id) || stale())
      return null

    try {
      const raw = await api.books.getInfo(id, options)
      const data = applyAcl(BookSchema, raw, `book.getInfo(${id})`)
      await overlayPendingProgress([data])

      if (stale())
        return null

      await offlineService.saveBookInfo(id, data).catch(() => {})

      return stale() ? null : data
    }
    catch (error) {
      if (!canUseOfflineFallback(error))
        throw error

      if (stale())
        return null

      const offlineData = await offlineService.getBookInfo(id)

      if (offlineData) {
        const book = applyAcl(BookSchema, offlineData, `book.getInfo(${id}) [offline]`)
        await overlayPendingProgress([book])

        return stale() ? null : book
      }

      throw error
    }
  }

  async startReading(id: number) {
    return api.books.startReading(id)
  }

  async suggestMetadata(id: number) {
    return applyAcl(BookMetadataSuggestionSchema, await api.books.suggestMetadata(id), 'book.suggestMetadata')
  }

  async updateInfo(id: number, data: BookUpdate) {
    const progressOnly = isProgressOnlyBookUpdate(data)
    const scope = getCacheScope()
    const isCurrent = captureQueryScope()

    const shouldQueue = (error: unknown) => progressOnly && isCurrent() && scope === getCacheScope() && canUseOfflineFallback(error)

    if (progressOnly && isEffectivelyOffline()) {
      await outboxService.enqueueBookProgress(id, data)

      return { success: true }
    }

    try {
      const result = await api.books.updateInfo(id, data)

      if (scope && data.language && result.success)
        await setCachedBookLanguage(scope, id, data.language)

      return result
    }
    catch (error) {
      if (shouldQueue(error)) {
        await outboxService.enqueueBookProgress(id, data)

        return { success: true }
      }

      throw error
    }
  }

  async analyzeBook(id: number) {
    return api.books.analyzeBook(id)
  }

  async analyzeVocabulary(id: number) {
    return api.books.analyzeVocabulary(id)
  }

  async updateCover(id: number, file: File) {
    const scope = getCacheScope()
    const result = await api.books.updateCover(id, file)

    if (scope && result.success)
      await offlineService.discardCover(scope, id).catch(() => {})

    return result
  }

  async updateStats(id: number, data: UpdateStatsDto) {
    const result = applyAcl(UpdateStatsResponseSchema, await api.books.updateStats(id, data), 'book.updateStats')

    if (result.stats.bookId !== id)
      throw new Error('Book stats belong to another book')

    return result
  }

  async upload(file: File, onUploadProgress?: (progress: UploadProgress) => void) {
    return api.books.upload(file, onUploadProgress)
  }

  async createCustomManga(params: { title: string, author?: string | null, language: string, type: string, requestId?: string }) {
    return api.books.createCustomBook(params)
  }

  async appendMangaChapter(bookId: number, fd: FormData) {
    const result = await api.books.appendMangaChapter(bookId, fd)
    const toc = BookSchema.shape.toc.parse(result.book.toc)

    return { ...result, book: { ...result.book, toc } }
  }

  async delete(id: number) {
    const scope = offlineService.getCacheScope()
    const result = await api.books.delete(id)

    if (!result.success)
      throw new Error('Book removal was not confirmed')

    this.removedAt.set(`${scope}:${id}`, ++this.shelfRevision)

    if (scope) {
      markRemoval(scope, id, true)
      await this.cleanup(scope, id)
    }

    if (scope === offlineService.getCacheScope())
      await offlineService.invalidateDictionaryCache()

    return result
  }

  async patchLocalBook(id: number, patch: Partial<Book>) {
    await offlineService.patchBook(id, patch)
  }
}
