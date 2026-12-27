import type { BookPages } from '../contract'
import type { PageDictEntry, PagePayload, TocItem } from '~/01.shared/types/models'
import type { MangaCacheRequirements } from '~/01.shared/types/models/cache'
import { z } from 'zod'
import { missingBookPages, missingMangaPages } from '~/00.infrastructure/database/offline-eviction'
import { getAppLanguage, getCacheScope, offlineService } from '~/00.infrastructure/database/offline.service'
import { guardRequest } from '~/00.infrastructure/database/request-context'
import { api } from '~/00.infrastructure/http/api.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { PageDictionaryResponseSchema, PagePayloadSchema, TocItemSchema } from '~/01.shared/types/schemas/book.schema'

async function readResource<T>(
  fetchRemote: () => Promise<T>,
  readLocal: () => Promise<T | null>,
  offlineResult: T,
  guard: () => void,
  sync = false,
) {
  guard()
  let networkError: unknown

  if (sync || !isEffectivelyOffline()) {
    try {
      const result = await fetchRemote()
      guard()

      return result
    }
    catch (error) {
      guard()

      if (!canUseOfflineFallback(error))
        throw error

      networkError = error
    }
  }

  const cached = await readLocal().catch((err) => {
    console.warn('[Repository] Failed to retrieve from offline cache:', err)

    return null
  })
  guard()

  if (cached === null && networkError)
    throw networkError

  return cached ?? offlineResult
}

async function getCachedPage(id: number, num: number) {
  const cached = await offlineService.getPage(id, num)

  if (!cached)
    return null

  const page = applyAcl(PagePayloadSchema, cached, `book.getPage(${id}, ${num}) [offline]`)

  // Legacy OCR used the resized image coordinates, so its boxes cannot be trusted.
  if (page.type === 'manga' && !page.ocrVersion)
    delete page.ocrBlocks

  return page
}

async function retainMatchingOcr(id: number, num: number, page: PagePayload) {
  if (page.type !== 'manga' || !page.ocrVersion)
    return

  const cached = await offlineService.getPage(id, num).catch(() => null)

  if (cached?.ocrVersion === page.ocrVersion && cached.ocrBlocks)
    page.ocrBlocks = cached.ocrBlocks
}

export const bookPages: BookPages = {
  async getToc(id: number, signal?: AbortSignal): Promise<TocItem[]> {
    const guard = guardRequest(signal)
    guard()

    try {
      const raw = await api.books.getToc(id, signal)
      guard()
      const data = applyAcl(z.array(TocItemSchema), raw, `book.getToc(${id})`)
      await offlineService.saveToc(id, data).catch(() => { })

      guard()

      return data
    }
    catch (error) {
      guard()

      if (!canUseOfflineFallback(error))
        throw error

      const offlineData = await offlineService.getToc(id)

      guard()

      if (offlineData)
        return applyAcl(z.array(TocItemSchema), offlineData, `book.getToc(${id}) [offline]`)

      throw error
    }
  },

  async getPage(
    id,
    num,
    isSync,
    options,
  ) {
    const guard = guardRequest(options?.signal)
    const fetchRemote = async () => {
      const raw = await api.books.getPage(
        id,
        num,
        isSync,
        options,
      )
      guard()

      if (!raw)
        return null

      const data = applyAcl(PagePayloadSchema, raw, `book.getPage(${id}, ${num})`)
      await retainMatchingOcr(id, num, data)
      guard()
      const saved = await offlineService.savePage(id, num, data).catch(() => false)

      if (isSync && options?.requireSavedPage && !saved)
        throw new Error('Page could not be saved to local storage')

      return data
    }

    return readResource<PagePayload | null>(
      fetchRemote,
      () => getCachedPage(id, num),
      null,
      guard,
      isSync,
    )
  },

  async getPageDict(id, num, signal) {
    const guard = guardRequest(signal, getAppLanguage())
    const fetchRemote = async () => {
      const raw = await api.books.getPageDict(id, num, signal)
      guard()
      const { pageDictionary } = applyAcl(PageDictionaryResponseSchema, raw, `book.getPageDict(${id}, ${num})`)
      await offlineService.savePageDictionary(id, num, pageDictionary).catch(() => {})

      return pageDictionary
    }

    return readResource(
      fetchRemote,
      () => offlineService.getPageDictionary(id, num),
      {},
      guard,
    )
  },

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
  },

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
  },

  async getMangaOcr(page: PagePayload, signal: AbortSignal, refresh = false) {
    if (isEffectivelyOffline())
      throw new Error('Recognition requires a connection')

    const guard = guardRequest(signal)
    guard()
    const { bookId, pageNum } = page
    const result = await api.books.getMangaOcr(
      bookId,
      pageNum,
      signal,
      refresh,
    )
    guard()

    const updated = PagePayloadSchema.parse({ ...page, ...result, localImageUrl: undefined })

    if (!updated.ocrBlocks || !updated.ocrVersion)
      throw new Error('Missing OCR data')

    await offlineService.savePage(bookId, pageNum, updated).catch(() => {})

    guard()

    return updated
  },

  async confirmMangaRead(id: number, page: number) {
    if (!isEffectivelyOffline())
      await api.books.confirmMangaRead(id, page)
  },

  async saveLocalPageDictionary(id: number, num: number, data: Record<string, PageDictEntry>) {
    await offlineService.savePageDictionary(id, num, data)
  },

  invalidateMangaOcr(bookId: number) {
    return offlineService.invalidateMangaOcr(bookId)
  },

  async saveLocalPage(id: number, num: number, data: PagePayload) {
    await offlineService.savePage(id, num, data)
  },

  async saveLocalToc(bookId: number, toc: TocItem[]) {
    await offlineService.saveToc(bookId, toc)
  },
}
