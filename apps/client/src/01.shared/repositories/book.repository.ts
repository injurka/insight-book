import type { BookMetadataSuggestion, BookSentenceCoverage } from '@injurka/insight-book-contracts'
import type { ApiRequestOptions } from '~/01.shared/services/api.service'
import type { MangaCacheRequirements } from '~/01.shared/services/offline-eviction'
import type { Book, BookStats, PageDictEntry, PagePayload, TocItem, UploadProgress } from '~/01.shared/types/models'
import { BookMetadataSuggestionSchema, BookSentenceCoverageSchema } from '@injurka/insight-book-contracts'
import { z } from 'zod'
import { applyAcl } from '~/01.shared/lib/acl'
import { getAuthContext } from '~/01.shared/lib/auth-context'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { api } from '~/01.shared/services/api.service'
import { markRemoval, pendingRemovals, setCachedBookLanguage } from '~/01.shared/services/offline-book'
import { missingBookPages, missingMangaPages } from '~/01.shared/services/offline-eviction'
import { getCacheScope, offlineService } from '~/01.shared/services/offline.service'
import { outboxService } from '~/01.shared/services/outbox.service'
import {
  BookSchema,
  PageDictionaryResponseSchema,
  PagePayloadSchema,
  PublicBooksResponseSchema,
  TocItemSchema,
} from '~/01.shared/types/schemas/book.schema'

export interface IBookRepository {
  queueProgress: (id: number, page: number) => Promise<void>
  flushProgress: () => Promise<void>
  list: () => Promise<Book[]>
  getPublic: (query: string, options?: ApiRequestOptions) => Promise<{ data: Book[], languages?: string[], total: number, page: number, limit: number }>
  getInfo: (id: number, options?: ApiRequestOptions) => Promise<Book | null>
  getSentenceCoverage: (id: number, signal?: AbortSignal) => Promise<BookSentenceCoverage>
  startReading: (id: number) => Promise<{ success: boolean }>
  suggestMetadata: (id: number) => Promise<BookMetadataSuggestion>
  updateInfo: (id: number, data: Partial<Book>) => Promise<{ success: boolean }>
  analyzeBook: (id: number) => Promise<{ success: boolean, stats: Book['stats'] }>
  analyzeVocabulary: (id: number) => Promise<{ success: boolean, lexicalStats: Pick<BookStats, 'posDistribution' | 'topWords' | 'lexicalDiversity' | 'totalWords' | 'totalSentences'> }>
  updateCover: (id: number, file: File) => Promise<{ success: boolean, coverUrl: string }>
  updateStats: (id: number, data: Partial<BookStats>) => Promise<{ success: boolean, stats: BookStats }>
  upload: (file: File, onUploadProgress?: (progress: UploadProgress) => void) => Promise<{ success: boolean, book: Book }>
  createCustomManga: (params: { title: string, author?: string | null, language: string, type: string, requestId?: string }) => Promise<{ success: boolean, book: Book }>
  appendMangaChapter: (bookId: number, fd: FormData) => Promise<{ success: boolean, book: Book }>
  delete: (id: number) => Promise<{ success: boolean }>

  // Offline specific methods for manual cache sync
  saveLocalBookInfo: (id: number, info: Book) => Promise<void>

  getToc: (id: number, signal?: AbortSignal) => Promise<TocItem[]>
  getPage: (id: number, num: number, isSync?: boolean, options?: ApiRequestOptions & { requireSavedPage?: boolean }) => Promise<PagePayload | null>
  missingBookPages: (id: number, total: number, pages?: number[]) => Promise<number[]>
  checkMangaCache: (id: number, total: number, requirements: MangaCacheRequirements) => Promise<{ missing: number[], unrecognized: number[] }>
  getMangaOcr: (page: PagePayload, signal: AbortSignal, refresh?: boolean) => Promise<PagePayload>
  confirmMangaRead: (id: number, page: number) => Promise<void>
  getPageDict: (id: number, num: number, signal?: AbortSignal) => Promise<Record<string, PageDictEntry>>
  saveLocalPageDictionary: (id: number, num: number, data: Record<string, PageDictEntry>) => Promise<void>
  invalidateMangaOcr: (bookId: number) => Promise<void>
  discardImage: (bookId: number, pageNum: number) => Promise<void>
  getLocalImage: (bookId: number, pageNum: number) => Promise<Blob | null | undefined>
  saveLocalPage: (id: number, num: number, data: PagePayload) => Promise<void>
  fetchImageBlob: (url: string, options?: ApiRequestOptions) => Promise<Blob>
  saveLocalImage: (bookId: number, pageNum: number, blob: Blob) => Promise<void>
  getLocalCovers: (bookIds: number[]) => Promise<Map<number, Blob>>
  getLocalCover: (bookId: number) => Promise<Blob | null | undefined>
  saveLocalCover: (bookId: number, blob: Blob) => Promise<void>
  saveLocalToc: (bookId: number, toc: TocItem[]) => Promise<void>
}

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

export class DefaultBookRepository implements IBookRepository {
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

  async list(): Promise<Book[]> {
    const auth = getAuthContext()
    const scope = offlineService.getCacheScope()
    const revision = this.shelfRevision

    if (auth.userId === null && !auth.isSingleMode)
      return []

    await this.retryCleanup(scope)

    const visible = (books: Book[]) => {
      const removed = new Set(scope ? pendingRemovals(scope) : [])

      return books.filter(book => !removed.has(book.id) && (this.removedAt.get(`${scope}:${book.id}`) ?? 0) <= revision)
    }

    try {
      const raw = await api.books.list()

      const data = applyAcl(z.array(BookSchema), raw, 'book.list()')
      await overlayPendingProgress(data)

      if (scope !== offlineService.getCacheScope())
        return []

      const books = visible(data)
      await offlineService.saveBooksList(books).catch(() => {})

      return visible(books)
    }
    catch (error) {
      if (!canUseOfflineFallback(error))
        throw error

      if (scope !== offlineService.getCacheScope())
        return []

      const offlineData = await offlineService.getBooksList()

      if (offlineData) {
        const books = applyAcl(z.array(BookSchema), offlineData, 'book.list() [offline]')
        await overlayPendingProgress(books)

        return visible(books)
      }

      throw error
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
    const stale = () => scope !== offlineService.getCacheScope()
      || (this.removedAt.get(`${scope}:${id}`) ?? 0) > revision || options?.signal?.aborted

    if (await this.cleanupPending(scope, id))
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

  async updateInfo(id: number, data: Partial<Book>) {
    const progressOnly = isProgressOnlyBookUpdate(data)

    if (progressOnly && isEffectivelyOffline()) {
      await outboxService.enqueueBookProgress(id, data)

      return { success: true }
    }

    try {
      const scope = getCacheScope()
      const result = await api.books.updateInfo(id, data)

      if (scope && data.language && result.success)
        await setCachedBookLanguage(scope, id, data.language)

      return result
    }
    catch (error) {
      if (progressOnly && canUseOfflineFallback(error)) {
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
    return api.books.updateCover(id, file)
  }

  async updateStats(id: number, data: Partial<BookStats>) {
    return api.books.updateStats(id, data)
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

  async saveLocalBookInfo(id: number, info: Book) {
    await offlineService.saveBookInfo(id, info)
  }

  async getToc(id: number, signal?: AbortSignal): Promise<TocItem[]> {
    try {
      const raw = await api.books.getToc(id, signal)
      signal?.throwIfAborted()
      const data = applyAcl(z.array(TocItemSchema), raw, `book.getToc(${id})`)
      await offlineService.saveToc(id, data).catch(() => { })

      return data
    }
    catch (error) {
      signal?.throwIfAborted()

      if (!canUseOfflineFallback(error))
        throw error

      const offlineData = await offlineService.getToc(id)

      if (offlineData)
        return applyAcl(z.array(TocItemSchema), offlineData, `book.getToc(${id}) [offline]`)

      throw error
    }
  }

  // eslint-disable-next-line complexity
  async getPage(
    id: number,
    num: number,
    isSync?: boolean,
    options?: ApiRequestOptions & { requireSavedPage?: boolean },
  ): Promise<PagePayload | null> {
    const isOffline = isEffectivelyOffline()
    const scope = getCacheScope()
    let networkError: unknown

    if (!isOffline || isSync) {
      try {
        const raw = await api.books.getPage(
          id,
          num,
          isSync,
          options,
        )

        if (scope !== getCacheScope())
          throw new DOMException('Session changed', 'AbortError')

        const data = raw ? applyAcl(PagePayloadSchema, raw, `book.getPage(${id}, ${num})`) : null

        options?.signal?.throwIfAborted()

        if (data?.type === 'manga' && data.ocrVersion) {
          const cached = await offlineService.getPage(id, num).catch(() => null)

          if (cached?.ocrVersion === data.ocrVersion && cached.ocrBlocks)
            data.ocrBlocks = cached.ocrBlocks
        }

        options?.signal?.throwIfAborted()

        if (data) {
          const saved = await offlineService.savePage(id, num, data).catch(() => false)

          if (isSync && options?.requireSavedPage && !saved)
            throw new Error('Page could not be saved to local storage')
        }

        return data
      }
      catch (error) {
        if (!canUseOfflineFallback(error))
          throw error

        networkError = error
      }
    }

    try {
      const cached = await offlineService.getPage(id, num)

      if (cached) {
        const data = applyAcl(PagePayloadSchema, cached, `book.getPage(${id}, ${num}) [offline]`)

        // Legacy OCR used the resized image coordinates, so its boxes cannot be trusted.
        if (data.type === 'manga' && !data.ocrVersion)
          delete data.ocrBlocks

        return data
      }
    }
    catch (err) {
      console.warn('[Repository] Failed to retrieve from offline cache:', err)
    }

    if (networkError)
      throw networkError

    // An uncached page must not turn an offline read into a 20-second network
    // timeout. The reader treats null as a missing offline page and can show
    // its normal empty/error state.
    if (isOffline && !isSync)
      return null

    const raw = await api.books.getPage(
      id,
      num,
      isSync,
      options,
    )
    const data = raw ? applyAcl(PagePayloadSchema, raw, `book.getPage(${id}, ${num})`) : null

    if (data) {
      const saved = await offlineService.savePage(id, num, data).catch(() => false)

      if (isSync && options?.requireSavedPage && !saved)
        throw new Error('Page could not be saved to local storage')
    }

    return data
  }

  async missingBookPages(id: number, total: number, pages?: number[]) {
    const scope = getCacheScope()

    if (!scope)
      throw new Error('Local cache unavailable')

    return missingBookPages(
      scope,
      id,
      total,
      pages,
    )
  }

  async checkMangaCache(id: number, total: number, requirements: MangaCacheRequirements) {
    const scope = getCacheScope()

    if (!scope)
      throw new Error('Local cache unavailable')

    return missingMangaPages(
      scope,
      id,
      total,
      requirements,
    )
  }

  async getMangaOcr(page: PagePayload, signal: AbortSignal, refresh = false) {
    if (isEffectivelyOffline())
      throw new Error('Recognition requires a connection')

    const scope = getCacheScope()
    const { bookId, pageNum } = page
    const result = await api.books.getMangaOcr(
      bookId,
      pageNum,
      signal,
      refresh,
    )
    signal.throwIfAborted()

    if (scope !== getCacheScope())
      throw new DOMException('Session changed', 'AbortError')

    const updated = PagePayloadSchema.parse({ ...page, ...result, localImageUrl: undefined })

    if (!updated.ocrBlocks || !updated.ocrVersion)
      throw new Error('Missing OCR data')

    await offlineService.savePage(bookId, pageNum, updated).catch(() => {})

    return updated
  }

  async confirmMangaRead(id: number, page: number) {
    if (!isEffectivelyOffline())
      await api.books.confirmMangaRead(id, page)
  }

  async getPageDict(id: number, num: number, signal?: AbortSignal): Promise<Record<string, PageDictEntry>> {
    const isOffline = isEffectivelyOffline()
    let networkError: unknown

    if (!isOffline) {
      try {
        const raw = await api.books.getPageDict(id, num, signal)
        const { pageDictionary: data } = applyAcl(PageDictionaryResponseSchema, raw, `book.getPageDict(${id}, ${num})`)
        await offlineService.savePageDictionary(id, num, data).catch(() => { })

        return data
      }
      catch (error) {
        if (!canUseOfflineFallback(error))
          throw error

        networkError = error
      }
    }

    try {
      const cached = await offlineService.getPageDictionary(id, num)

      if (cached)
        return cached
    }
    catch (err) {
      console.warn('[Repository] Failed to retrieve from offline cache:', err)
    }

    if (networkError)
      throw networkError

    if (isEffectivelyOffline())
      return {}

    const raw = await api.books.getPageDict(id, num, signal)
    const { pageDictionary: data } = applyAcl(PageDictionaryResponseSchema, raw, `book.getPageDict(${id}, ${num})`)
    await offlineService.savePageDictionary(id, num, data).catch(() => { })

    return data
  }

  async saveLocalPageDictionary(id: number, num: number, data: Record<string, PageDictEntry>) {
    await offlineService.savePageDictionary(id, num, data)
  }

  invalidateMangaOcr(bookId: number) {
    return offlineService.invalidateMangaOcr(bookId)
  }

  discardImage(bookId: number, pageNum: number) {
    return offlineService.discardImage(bookId, pageNum)
  }

  async getLocalImage(bookId: number, pageNum: number) {
    return offlineService.getImage(bookId, pageNum)
  }

  async saveLocalPage(id: number, num: number, data: PagePayload) {
    await offlineService.savePage(id, num, data)
  }

  async fetchImageBlob(url: string, options?: ApiRequestOptions) {
    return api.books.fetchImageBlob(url, options)
  }

  async saveLocalImage(bookId: number, pageNum: number, blob: Blob) {
    await offlineService.saveImage(bookId, pageNum, blob)
  }

  async getLocalCovers(bookIds: number[]) {
    return offlineService.getCovers(bookIds)
  }

  async getLocalCover(bookId: number) {
    return offlineService.getCover(bookId)
  }

  async saveLocalCover(bookId: number, blob: Blob) {
    await offlineService.saveCover(bookId, blob)
  }

  async saveLocalToc(bookId: number, toc: TocItem[]) {
    await offlineService.saveToc(bookId, toc)
  }
}

export const bookRepository: IBookRepository = new DefaultBookRepository()
