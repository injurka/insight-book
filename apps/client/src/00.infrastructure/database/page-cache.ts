import type { PageDictEntry, PagePayload } from '~/01.shared/types/models'
import { EPUB_NLP_VERSION } from '@injurka/insight-book-contracts'
import { getAppLanguage, getCacheScope, runWithQuotaRecovery, safeRead } from './cache-context'
import { cloneForStorage, estimateValueBytes, offlineDb } from './offline-db'
import { adjustUsage, deleteTracked, getTrackedScopeBytes, putTracked } from './offline-quota'

export const pageCache = {
  async savePage(bookId: number, pageNum: number, payload: PagePayload) {
    const scope = getCacheScope()

    if (!scope)
      return

    if (payload.nlpVersion !== undefined && payload.nlpVersion !== EPUB_NLP_VERSION)
      return false

    const cloned = cloneForStorage(payload)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    return runWithQuotaRecovery(
      scope,
      sizeBytes,
      () => putTracked(offlineDb.bookPages, {
        scope,
        bookId,
        pageNum,
        payload: cloned,
        sizeBytes,
        updatedAt: now,
        accessedAt: now,
      }, cloned.nlpLanguage ? { bookId, language: cloned.nlpLanguage } : undefined),
      true,
    )
  },

  async getPage(bookId: number, pageNum: number): Promise<PagePayload | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const row = await safeRead(() => offlineDb.bookPages.get([scope, bookId, pageNum]), () => deleteTracked(offlineDb.bookPages, [scope, bookId, pageNum], scope))

    if (!row)
      return null

    if (row.payload.nlpVersion !== undefined && row.payload.nlpVersion !== EPUB_NLP_VERSION)
      return null

    if (row.payload.nlpLanguage) {
      const current = await offlineDb.books.get([scope, bookId])

      if (current?.info.language && current.info.language !== row.payload.nlpLanguage)
        return null
    }

    void offlineDb.bookPages.update([scope, bookId, pageNum], { accessedAt: Date.now() }).catch(() => {})

    return row.payload
  },

  async invalidateMangaOcr(bookId: number) {
    const scope = getCacheScope()

    if (!scope)
      return

    await getTrackedScopeBytes(scope)
    await offlineDb.transaction(
      'rw',
      offlineDb.cacheUsage,
      offlineDb.bookPages,
      offlineDb.bookPageDicts,
      async () => {
        let delta = 0
        await offlineDb.bookPages.where({ scope, bookId }).modify((row) => {
          delta -= row.sizeBytes
          delete row.payload.ocrBlocks
          delete row.payload.ocrVersion
          row.sizeBytes = estimateValueBytes(row.payload)
          delta += row.sizeBytes
        })
        const dictionaries = offlineDb.bookPageDicts.where({ scope, bookId })
        await dictionaries.clone().each((row) => {
          delta -= row.sizeBytes
        })
        await dictionaries.delete()
        await adjustUsage(scope, delta)
      },
    )
  },

  async savePageDictionary(bookId: number, pageNum: number, dict: Record<string, PageDictEntry>) {
    const scope = getCacheScope()

    if (!scope)
      return

    const targetLang = getAppLanguage()
    const cloned = cloneForStorage(dict)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    await runWithQuotaRecovery(
      scope,
      sizeBytes,
      () => putTracked(offlineDb.bookPageDicts, {
        scope,
        bookId,
        pageNum,
        targetLang,
        dict: cloned,
        sizeBytes,
        updatedAt: now,
        accessedAt: now,
      }),
      true,
    )
  },

  async getPageDictionary(bookId: number, pageNum: number): Promise<Record<string, PageDictEntry> | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const targetLang = getAppLanguage()
    const row = await safeRead(() => offlineDb.bookPageDicts.get([scope, bookId, pageNum, targetLang]), () => deleteTracked(offlineDb.bookPageDicts, [scope, bookId, pageNum, targetLang], scope))

    if (!row)
      return null

    void offlineDb.bookPageDicts.update([scope, bookId, pageNum, targetLang], { accessedAt: Date.now() }).catch(() => {})

    return row.dict
  },
}
