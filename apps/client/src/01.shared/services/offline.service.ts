import type { Book, DictDeck, Highlight, LlmAnalysis, PageDictEntry, PagePayload, TocItem, UserDictItem } from '../types/models'
import type { DictionaryPage, DictionaryPageOptions } from '../types/schemas/dictionary.schema'
import type { TtsCacheMetadata } from '../types/schemas/tts.schema'
import type { BookCacheStat, CacheStatsSummary } from './offline-eviction'
import { ANALYSIS_CACHE_VERSION, EPUB_NLP_VERSION } from '@injurka/insight-book-contracts'
import { isReusableLocalTtsKey, ttsBase64ToBlob, unknownTtsMetadata } from '~/01.shared/lib/tts-cache'
import { useGlobalSettingsStore } from '../store/settings.store'
import { hasActiveAuthSession } from './auth-session.service'
import { purgeBook, setCachedBookLanguage } from './offline-book'
import { cloneForStorage, estimateValueBytes, extractTtsBookId, offlineDb } from './offline-db'
import { collectScopeCacheStats, evictLruForScope, isQuotaError } from './offline-eviction'
import {
  buildMediaCachePath,
  buildTtsCacheHeaders,
  findMediaTts,
  getMediaCache,
  safeCacheMatch,
  safeCachePut,
} from './offline-media'
import { adjustUsage, deleteTracked, getTrackedScopeBytes, putTracked } from './offline-quota'

export type { BookCacheStat, CacheStatsSummary }

const DEFAULT_MAX_CACHE_BYTES = 150 * 1024 * 1024
const L1_ANALYSIS_MAX_SIZE = 100
const l1AnalysisCache = new Map<string, LlmAnalysis>()

export interface OfflineServiceHandlers {
  onQuotaExceeded?: () => void
  maxCacheBytes?: number
}

let offlineHandlers: OfflineServiceHandlers = {}

/**
 * Configures UI callbacks (such as quota-exceeded toast/navigation) and optional
 * cache quota limits from app bootstrap without importing router or UI stores.
 */
export function configureOfflineService(handlers: OfflineServiceHandlers): void {
  offlineHandlers = { ...offlineHandlers, ...handlers }
}

/**
 * Returns the active user cache scope (`u<userId>`), or `null` when signed out.
 * Guarantees strict per-user isolation across IndexedDB and Cache API.
 */
export function getCacheScope(): string | null {
  try {
    const uid = localStorage.getItem('insight_uid')

    if (hasActiveAuthSession() && uid && /^\d+$/.test(uid) && Number(uid) > 0)
      return `u${uid}`

    if (localStorage.getItem('insight_auth_mode') === 'single')
      return 'u1'
  }
  catch { }

  return null
}

export function getAppLanguage(): string {
  if (getActivePinia())
    return useGlobalSettingsStore().appLanguage

  try {
    const saved = localStorage.getItem('global-app-language')

    if (saved)
      return JSON.parse(saved) as string
  }
  catch { }

  return 'ru'
}

function buildL1AnalysisKey(
  scope: string,
  srcLang: string,
  targetLang: string,
  normalizedText: string,
): string {
  return `${scope}|${srcLang}|${targetLang}|${normalizedText}`
}

function getL1Analysis(key: string): LlmAnalysis | null {
  if (!l1AnalysisCache.has(key))
    return null

  const val = l1AnalysisCache.get(key)!
  l1AnalysisCache.delete(key)
  l1AnalysisCache.set(key, val)

  return val
}

function setL1Analysis(key: string, analysis: LlmAnalysis): void {
  if (l1AnalysisCache.has(key)) {
    l1AnalysisCache.delete(key)
  }
  else if (l1AnalysisCache.size >= L1_ANALYSIS_MAX_SIZE) {
    const oldestKey = l1AnalysisCache.keys().next().value

    if (oldestKey !== undefined)
      l1AnalysisCache.delete(oldestKey)
  }

  l1AnalysisCache.set(key, analysis)
}

function groupTextsByNormalized(texts: string[]): Map<string, string[]> {
  const textsByNorm = new Map<string, string[]>()

  for (const text of texts) {
    const normalizedText = text.trim().toLowerCase()

    if (!normalizedText)
      continue

    const list = textsByNorm.get(normalizedText)

    if (list)
      list.push(text)
    else
      textsByNorm.set(normalizedText, [text])
  }

  return textsByNorm
}

function resolveL1AnalysisHits(
  textsByNorm: Map<string, string[]>,
  scope: string,
  normalizedSrc: string,
  targetLang: string,
  result: Map<string, LlmAnalysis>,
): string[] {
  const missingNorms: string[] = []

  for (const [normalizedText, originalTexts] of textsByNorm) {
    const l1Hit = getL1Analysis(buildL1AnalysisKey(
      scope,
      normalizedSrc,
      targetLang,
      normalizedText,
    ))

    if (l1Hit)
      originalTexts.forEach(text => result.set(text, l1Hit))
    else
      missingNorms.push(normalizedText)
  }

  return missingNorms
}

async function trimScopeIfOverQuota(scope: string): Promise<void> {
  const limit = offlineHandlers.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES

  if (limit <= 0)
    return

  const totalBytes = await getTrackedScopeBytes(scope).catch(() => 0)

  if (totalBytes <= limit)
    return

  const targetBytes = Math.floor(limit * 0.8)
  await evictLruForScope(scope, totalBytes - targetBytes).catch(() => {})
}

async function runWithQuotaRecovery(
  scope: string,
  estimatedBytes: number,
  writeOp: () => Promise<unknown>,
  shouldTrim = false,
): Promise<boolean> {
  async function write() {
    if (await writeOp() === false)
      return false

    if (shouldTrim)
      await trimScopeIfOverQuota(scope)

    return true
  }

  try {
    return await write()
  }
  catch (err) {
    if (!isQuotaError(err)) {
      console.warn('[OfflineService] IndexedDB write failed:', err)

      return false
    }

    const bytesToFree = Math.max(estimatedBytes * 2, 2 * 1024 * 1024)
    const freed = await evictLruForScope(scope, bytesToFree).catch(() => 0)

    if (freed > 0) {
      try {
        return await write()
      }
      catch (retryErr) {
        if (!isQuotaError(retryErr))
          return false
      }
    }

    offlineHandlers.onQuotaExceeded?.()

    return false
  }
}

async function safeRead<T>(readOp: () => Promise<T | undefined>, onCorrupted?: () => Promise<unknown>): Promise<T | null> {
  try {
    return (await readOp()) ?? null
  }
  catch (err) {
    console.error('[OfflineService] Error reading from IndexedDB:', err)
    await onCorrupted?.().catch(() => {})

    return null
  }
}

async function findIndexedTts(scope: string, hashKey: string): Promise<{ blob: Blob, metadata: TtsCacheMetadata } | null> {
  const bookId = extractTtsBookId(hashKey)
  let record = await safeRead(() => offlineDb.mediaBlobs.get([scope, 'tts', bookId, hashKey]))

  if (!record) {
    const candidates = await offlineDb.mediaBlobs.where('[scope+kind]').equals([scope, 'tts']).toArray().catch(() => [])
    record = candidates.find(item => isReusableLocalTtsKey(item.key, hashKey)) ?? null
  }

  if (!record)
    return null

  const now = Date.now()
  void offlineDb.mediaBlobs.update([record.scope, 'tts', record.bookId, record.key], { accessedAt: now }).catch(() => {})

  if (record.data)
    return { blob: new Blob([record.data], { type: record.mimeType || 'audio/mpeg' }), metadata: record.metadata || unknownTtsMetadata() }

  if (record.audioBase64)
    return { blob: ttsBase64ToBlob(record.audioBase64), metadata: record.metadata || unknownTtsMetadata() }

  return null
}

async function findLocalTts(hashKey: string): Promise<{ blob: Blob, metadata: TtsCacheMetadata } | null> {
  const scope = getCacheScope()

  if (!scope)
    return null

  const cache = await getMediaCache()

  if (cache) {
    const fromCache = await findMediaTts(cache, scope, hashKey)

    if (fromCache)
      return fromCache
  }

  return findIndexedTts(scope, hashKey)
}

function matchesDictionaryWord(
  item: UserDictItem | null | undefined,
  word: string,
  language: string | undefined,
  targetLang: string,
): item is UserDictItem {
  return !!item && item.word === word && !!item.language
    && (!language || item.language === language)
    && (item.targetLanguage || 'ru') === targetLang
}

async function findCachedDictionaryWord(word: string, language?: string): Promise<UserDictItem | null> {
  const scope = getCacheScope()
  const targetLang = getAppLanguage()

  if (!scope)
    return null

  const directRows = language
    ? [await safeRead(() => offlineDb.dictionaryWords.get([scope, targetLang, language, word]))]
    : await offlineDb.dictionaryWords.where('[scope+targetLang+word]').equals([scope, targetLang, word]).toArray().catch(() => [])

  const snapshotRow = await safeRead(() => offlineDb.dictionarySnapshots.get([scope, targetLang]))
  const snapshotItems = snapshotRow?.words || []
  const matches = new Map<string, UserDictItem>()

  for (const item of [...snapshotItems, ...directRows.map(row => row?.item)]) {
    if (matchesDictionaryWord(
      item,
      word,
      language,
      targetLang,
    )) {
      matches.set(item.language, item)
    }
  }

  if (scope !== getCacheScope() || targetLang !== getAppLanguage())
    return null

  return matches.size === 1 ? [...matches.values()][0] : null
}

export const offlineService = {
  getCacheScope,

  async availableCacheBytes() {
    const scope = getCacheScope()
    const max = offlineHandlers.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES
    const device = await this.getStorageEstimate()
    const used = scope ? await getTrackedScopeBytes(scope) : 0

    return Math.max(0, Math.min(max > 0 ? max - used : Infinity, device?.quota ? device.quota - device.usage : Infinity))
  },

  clearMemoryCache(): void {
    l1AnalysisCache.clear()
  },

  async evictLru(bytesToFree: number): Promise<number> {
    const scope = getCacheScope()

    if (!scope)
      return 0

    return evictLruForScope(scope, bytesToFree)
  },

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

  async discardImage(bookId: number, pageNum: number) {
    const scope = getCacheScope()

    if (!scope)
      return

    const key = String(pageNum)
    await deleteTracked(offlineDb.mediaBlobs, [scope, 'image', bookId, key], scope)
    const cache = await getMediaCache()
    await cache?.delete(buildMediaCachePath(
      scope,
      'image',
      bookId,
      key,
    ))
  },

  async saveImage(bookId: number, pageNum: number, blob: Blob) {
    const scope = getCacheScope()

    if (!scope)
      return

    const key = String(pageNum)
    const now = Date.now()
    const cache = await getMediaCache()
    let storedInCacheApi = false

    if (cache) {
      storedInCacheApi = await safeCachePut(cache, buildMediaCachePath(
        scope,
        'image',
        bookId,
        key,
      ), new Response(blob, {
        headers: {
          'Content-Type': blob.type,
          'Content-Length': blob.size.toString(),
        },
      }))
    }

    const data = storedInCacheApi ? undefined : await blob.arrayBuffer()

    await runWithQuotaRecovery(
      scope,
      blob.size,
      () => putTracked(offlineDb.mediaBlobs, {
        scope,
        kind: 'image',
        bookId,
        key,
        data,
        mimeType: blob.type || 'image/webp',
        storedInCacheApi,
        sizeBytes: blob.size,
        updatedAt: now,
        accessedAt: now,
      }),
      true,
    )
  },

  async getImage(bookId: number, pageNum: number): Promise<Blob | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const key = String(pageNum)
    const cache = await getMediaCache()

    if (cache) {
      const res = await safeCacheMatch(cache, buildMediaCachePath(
        scope,
        'image',
        bookId,
        key,
      ))

      if (res) {
        void offlineDb.mediaBlobs.update([scope, 'image', bookId, key], { accessedAt: Date.now() }).catch(() => {})

        return res.blob()
      }
    }

    const row = await safeRead(() => offlineDb.mediaBlobs.get([scope, 'image', bookId, key]), () => deleteTracked(offlineDb.mediaBlobs, [scope, 'image', bookId, key], scope))

    if (!row?.data)
      return null

    void offlineDb.mediaBlobs.update([scope, 'image', bookId, key], { accessedAt: Date.now() }).catch(() => {})

    return new Blob([row.data], { type: row.mimeType || 'image/webp' })
  },

  async saveCover(bookId: number, blob: Blob) {
    const scope = getCacheScope()

    if (!scope)
      return

    const key = 'cover'
    const now = Date.now()
    const cache = await getMediaCache()
    let storedInCacheApi = false

    if (cache) {
      storedInCacheApi = await safeCachePut(cache, buildMediaCachePath(
        scope,
        'cover',
        bookId,
        key,
      ), new Response(blob, {
        headers: {
          'Content-Type': blob.type,
          'Content-Length': blob.size.toString(),
        },
      }))
    }

    const data = storedInCacheApi ? undefined : await blob.arrayBuffer()

    await runWithQuotaRecovery(
      scope,
      blob.size,
      () => putTracked(offlineDb.mediaBlobs, {
        scope,
        kind: 'cover',
        bookId,
        key,
        data,
        mimeType: blob.type || 'image/webp',
        storedInCacheApi,
        sizeBytes: blob.size,
        updatedAt: now,
        accessedAt: now,
      }),
      true,
    )
  },

  async getCover(bookId: number): Promise<Blob | null> {
    return (await this.getCovers([bookId])).get(bookId) ?? null
  },

  async getCovers(bookIds: number[]): Promise<Map<number, Blob>> {
    const scope = getCacheScope()
    const result = new Map<number, Blob>()

    if (!scope || !bookIds.length)
      return result

    const cache = await getMediaCache()
    const keys = bookIds.map((id): [string, 'cover', number, string] => [scope, 'cover', id, 'cover'])
    const rows = await offlineDb.mediaBlobs.bulkGet(keys)
    const now = Date.now()

    for (let offset = 0; offset < rows.length; offset += 8) {
      await Promise.all(rows.slice(offset, offset + 8).map(async (row) => {
        if (!row)
          return

        if (row.data) {
          result.set(row.bookId, new Blob([row.data], { type: row.mimeType || 'image/webp' }))
        }
        else if (cache && row.storedInCacheApi) {
          const response = await safeCacheMatch(cache, buildMediaCachePath(
            scope,
            'cover',
            row.bookId,
            row.key,
          ))

          if (response)
            result.set(row.bookId, await response.blob())
        }
      }))
    }

    if (getCacheScope() !== scope)
      return new Map()

    if (result.size) {
      const hits = keys.filter(([, , id]) => result.has(id))
      void offlineDb.mediaBlobs.where(':id').anyOf(hits).modify({ accessedAt: now }).catch(() => {})
    }

    return result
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

  async saveHighlights(bookId: number, highlights: Highlight[]) {
    const scope = getCacheScope()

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

  async getHighlights(bookId: number): Promise<Highlight[] | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const row = await safeRead(() => offlineDb.bookHighlights.get([scope, bookId]), () => offlineDb.bookHighlights.delete([scope, bookId]))

    return row?.highlights ?? null
  },

  async invalidateDictionaryCache() {
    const scope = getCacheScope()

    if (!scope)
      return

    await offlineDb.transaction('rw', [offlineDb.dictionaryWords, offlineDb.dictionaryPages, offlineDb.dictionarySnapshots], async () => {
      await Promise.all([
        offlineDb.dictionaryWords.where('scope').equals(scope).delete(),
        offlineDb.dictionaryPages.where('scope').equals(scope).delete(),
        offlineDb.dictionarySnapshots.where('scope').equals(scope).delete(),
      ])
    }).catch(err => console.warn('[OfflineService] Failed to invalidate dictionary cache:', err))
  },

  async saveDictionaryWord(word: UserDictItem) {
    const scope = getCacheScope()

    if (!scope)
      return

    const targetLang = getAppLanguage()
    const cloned = cloneForStorage(word)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    await runWithQuotaRecovery(scope, sizeBytes, () => offlineDb.dictionaryWords.put({
      scope,
      targetLang,
      language: cloned.language,
      word: cloned.word,
      item: cloned,
      sizeBytes,
      updatedAt: now,
    }))
  },

  async getCharacterCandidates(language: string, characters: string) {
    const scope = getCacheScope()
    const targetLang = getAppLanguage()

    if (!scope)
      return []

    const symbols = new Set(characters)
    const candidates = new Map<number, string>()
    function check(card: UserDictItem) {
      if (card.id > 0 && card.language === language && [...card.word].some(char => symbols.has(char)))
        candidates.set(card.id, card.word)
    }
    await offlineDb.dictionaryWords.where('[scope+targetLang]').equals([scope, targetLang]).until(() => candidates.size >= 16).each(row => check(row.item))

    if (candidates.size < 16) {
      await offlineDb.dictionaryPages.where('[scope+targetLang]').equals([scope, targetLang]).until(() => candidates.size >= 16).each(row => row.page.items.forEach(check))
    }

    if (!candidates.size) {
      const legacy = await offlineDb.dictionarySnapshots.get([scope, targetLang])

      for (const card of legacy?.words ?? []) {
        check(card)

        if (candidates.size >= 16)
          break
      }
    }

    return [...candidates].slice(0, 16).map(([id, word]) => ({ id, word }))
  },

  async getDictionaryWord(word: string, language?: string): Promise<UserDictItem | null> {
    return findCachedDictionaryWord(word, language)
  },

  async saveDictionaryPage(options: DictionaryPageOptions, page: DictionaryPage) {
    const scope = getCacheScope()

    if (!scope)
      return

    const targetLang = getAppLanguage()
    const optionsKey = JSON.stringify(options)
    const cloned = cloneForStorage(page)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    await runWithQuotaRecovery(scope, sizeBytes, () => offlineDb.dictionaryPages.put({
      scope,
      targetLang,
      optionsKey,
      page: cloned,
      sizeBytes,
      updatedAt: now,
    }))
  },

  async getDictionaryPage(options: DictionaryPageOptions): Promise<DictionaryPage | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const targetLang = getAppLanguage()
    const optionsKey = JSON.stringify(options)
    const row = await safeRead(() => offlineDb.dictionaryPages.get([scope, targetLang, optionsKey]), () => offlineDb.dictionaryPages.delete([scope, targetLang, optionsKey]))

    return row?.page ?? null
  },

  async saveDictionary(words: UserDictItem[]) {
    const scope = getCacheScope()

    if (!scope)
      return

    const targetLang = getAppLanguage()
    const cloned = cloneForStorage(words)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    await runWithQuotaRecovery(scope, sizeBytes, () => offlineDb.dictionarySnapshots.put({
      scope,
      targetLang,
      words: cloned,
      sizeBytes,
      updatedAt: now,
    }))
  },

  async getDictionary(): Promise<UserDictItem[] | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const targetLang = getAppLanguage()
    const row = await safeRead(() => offlineDb.dictionarySnapshots.get([scope, targetLang]), () => offlineDb.dictionarySnapshots.delete([scope, targetLang]))

    return row?.words ?? null
  },

  async saveDecks(decks: DictDeck[], targetLang = getAppLanguage()) {
    const scope = getCacheScope()

    if (!scope)
      return

    const cloned = cloneForStorage(decks)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    await runWithQuotaRecovery(scope, sizeBytes, () => offlineDb.decks.put({
      scope,
      targetLang,
      decks: cloned,
      sizeBytes,
      updatedAt: now,
    }))
  },

  async getDecks(targetLang = getAppLanguage()): Promise<DictDeck[] | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const row = await safeRead(() => offlineDb.decks.get([scope, targetLang]), () => offlineDb.decks.delete([scope, targetLang]))

    return row?.decks ?? null
  },

  async saveAnalysis(
    text: string,
    analysis: LlmAnalysis,
    srcLang?: string,
    targetLang = getAppLanguage(),
  ) {
    if (!text || !analysis)
      return false

    const scope = getCacheScope()

    if (!scope)
      return false

    const normalizedSrc = (srcLang || 'any').toLowerCase().trim()
    const normalizedText = text.trim().toLowerCase()
    const cloned = cloneForStorage(analysis)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    const saved = await runWithQuotaRecovery(
      scope,
      sizeBytes,
      () => putTracked(offlineDb.analyses, {
        scope,
        srcLang: normalizedSrc,
        targetLang,
        normalizedText,
        version: ANALYSIS_CACHE_VERSION,
        analysis: cloned,
        sizeBytes,
        updatedAt: now,
        accessedAt: now,
      }),
      true,
    )

    if (saved) {
      setL1Analysis(buildL1AnalysisKey(
        scope,
        normalizedSrc,
        targetLang,
        normalizedText,
      ), cloned)
    }

    return saved
  },

  async saveAnalyses(items: { sentence: string, analysis: LlmAnalysis }[], language: string, targetLang: string) {
    const scope = getCacheScope()

    if (!scope)
      return false

    const srcLang = language.trim().toLowerCase()
    const now = Date.now()
    const unique = new Map(items.map(item => [item.sentence.trim().toLowerCase(), item.analysis]))
    const rows = [...unique].map(([normalizedText, value]) => {
      const analysis = cloneForStorage(value)

      return {
        scope,
        srcLang,
        targetLang,
        normalizedText,
        version: ANALYSIS_CACHE_VERSION,
        analysis,
        sizeBytes: estimateValueBytes(analysis),
        accessedAt: now,
        updatedAt: now,
      }
    })
    const saved = await runWithQuotaRecovery(
      scope,
      rows.reduce((sum, row) => sum + row.sizeBytes, 0),
      () => putTracked(offlineDb.analyses, rows),
      true,
    )

    if (saved) {
      for (const row of rows) {
        setL1Analysis(buildL1AnalysisKey(
          scope,
          srcLang,
          targetLang,
          row.normalizedText,
        ), row.analysis)
      }
    }

    return saved
  },

  async getAnalysis(text: string, srcLang?: string): Promise<LlmAnalysis | null> {
    if (!text)
      return null

    const scope = getCacheScope()

    if (!scope)
      return null

    const targetLang = getAppLanguage()
    const normalizedSrc = (srcLang || 'any').toLowerCase().trim()
    const normalizedText = text.trim().toLowerCase()
    const l1Key = buildL1AnalysisKey(
      scope,
      normalizedSrc,
      targetLang,
      normalizedText,
    )

    const l1Hit = getL1Analysis(l1Key)

    if (l1Hit)
      return l1Hit

    const row = await safeRead(() => offlineDb.analyses.get([scope, normalizedSrc, targetLang, normalizedText]), () => deleteTracked(offlineDb.analyses, [scope, normalizedSrc, targetLang, normalizedText], scope))

    if (!row)
      return null

    setL1Analysis(l1Key, row.analysis)
    void offlineDb.analyses.update([scope, normalizedSrc, targetLang, normalizedText], { accessedAt: Date.now() }).catch(() => {})

    return row.analysis
  },

  async getAnalyses(texts: string[], srcLang?: string, persistedOnly = false): Promise<Map<string, LlmAnalysis>> {
    const result = new Map<string, LlmAnalysis>()
    const scope = texts.length > 0 ? getCacheScope() : null

    if (!scope)
      return result

    const targetLang = getAppLanguage()
    const normalizedSrc = (srcLang || 'any').toLowerCase().trim()
    const textsByNorm = groupTextsByNormalized(texts)
    const missingNorms = persistedOnly
      ? [...textsByNorm.keys()]
      : resolveL1AnalysisHits(
          textsByNorm,
          scope,
          normalizedSrc,
          targetLang,
          result,
        )

    if (missingNorms.length === 0)
      return result

    const keys: Array<[string, string, string, string]> = missingNorms.map(normalizedText => [
      scope,
      normalizedSrc,
      targetLang,
      normalizedText,
    ])
    const rows = await safeRead(() => offlineDb.analyses.bulkGet(keys))

    if (!rows)
      return result

    const now = Date.now()
    const accessedUpdates: Array<{ key: [string, string, string, string], changes: { accessedAt: number } }> = []

    rows.forEach((row, index) => {
      if (!row || (persistedOnly && row.version !== ANALYSIS_CACHE_VERSION))
        return

      const normalizedText = missingNorms[index]
      const l1Key = buildL1AnalysisKey(
        scope,
        normalizedSrc,
        targetLang,
        normalizedText,
      )

      setL1Analysis(l1Key, row.analysis)
      textsByNorm.get(normalizedText)?.forEach(text => result.set(text, row.analysis))
      accessedUpdates.push({ key: keys[index], changes: { accessedAt: now } })
    })

    if (accessedUpdates.length > 0)
      void offlineDb.analyses.bulkUpdate(accessedUpdates).catch(() => {})

    return result
  },

  async saveTts(hashKey: string, audioBase64: string, metadata?: TtsCacheMetadata) {
    const scope = getCacheScope()

    if (!scope)
      return false

    const blob = ttsBase64ToBlob(audioBase64)
    const bookId = extractTtsBookId(hashKey)
    const now = Date.now()
    const cache = await getMediaCache()
    let storedInCacheApi = false

    if (cache) {
      storedInCacheApi = await safeCachePut(cache, buildMediaCachePath(
        scope,
        'tts',
        bookId,
        hashKey,
      ), new Response(blob, { headers: buildTtsCacheHeaders(blob, metadata) }))
    }

    return runWithQuotaRecovery(
      scope,
      blob.size,
      () => putTracked(offlineDb.mediaBlobs, {
        scope,
        kind: 'tts',
        bookId,
        key: hashKey,
        audioBase64: storedInCacheApi ? undefined : audioBase64,
        metadata: metadata || unknownTtsMetadata(),
        storedInCacheApi,
        sizeBytes: blob.size,
        updatedAt: now,
        accessedAt: now,
      }),
      true,
    )
  },

  async getTtsBlob(hashKey: string): Promise<Blob | null> {
    return (await findLocalTts(hashKey))?.blob || null
  },

  async getTtsMetadata(hashKey: string): Promise<TtsCacheMetadata | null> {
    return (await findLocalTts(hashKey))?.metadata || null
  },

  async getStorageEstimate(): Promise<{ usage: number, quota: number } | null> {
    if (navigator.storage && navigator.storage.estimate) {
      try {
        const estimate = await navigator.storage.estimate()

        return { usage: estimate.usage || 0, quota: estimate.quota || 0 }
      }
      catch {
        return null
      }
    }

    return null
  },

  async requestPersistentStorage(): Promise<boolean> {
    if (navigator.storage && navigator.storage.persist) {
      try {
        return await navigator.storage.persist()
      }
      catch {
        return false
      }
    }

    return false
  },

  async getCacheStats(): Promise<CacheStatsSummary> {
    const scope = getCacheScope()

    if (!scope)
      return { bookStats: {}, totalDictionaryWords: 0, totalSizeBytes: 0 }

    try {
      return await collectScopeCacheStats(scope)
    }
    catch (error) {
      console.warn('[OfflineService] Failed to compute cache stats:', error)

      return { bookStats: {}, totalDictionaryWords: 0, totalSizeBytes: 0 }
    }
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
