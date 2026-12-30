import type { ImportCsvRequest, WordSelection } from '@injurka/insight-book-contracts'
import type { IDictionaryRepository } from '../contract'
import type { WordChange, WordChanges } from '~/00.infrastructure/database/dictionary-changes'
import type {
  DictDeck,
  DictionaryWordSave,
  UserDictItem,
} from '~/01.shared/types/models'
import type { ApiRequestOptions } from '~/01.shared/types/requests'
import type { DictionaryPage, DictionaryPageOptions } from '~/01.shared/types/schemas/dictionary.schema'
import { z } from 'zod'
import { captureCacheRead } from '~/00.infrastructure/database/cache-revision'
import { dictionaryChangeKey, dictionaryWordKey, projectDictionaryPage, projectDictionaryWord, projectDictionaryWords } from '~/00.infrastructure/database/dictionary-changes'
import { getAppLanguage, getCacheScope, offlineService } from '~/00.infrastructure/database/offline.service'
import { guardRequest } from '~/00.infrastructure/database/request-context'
import { api } from '~/00.infrastructure/http/api.service'
import { generateIdempotencyKey, outboxService } from '~/00.infrastructure/outbox/outbox.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { getAuthContext } from '~/01.shared/lib/auth-context'
import { filterDictionary } from '~/01.shared/lib/filter-dictionary'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { BookDeckDraftSchema, BookDeckWordSchema } from '~/01.shared/types/schemas/book-deck.schema'
import { CachedDictionaryPageSchema, CatalogDeckSchema, CatalogWordSchema, DictDeckSchema, DictionaryPageSchema, PromptItemSchema, UserDictItemSchema } from '~/01.shared/types/schemas/dictionary.schema'

function dictionaryCacheScope() {
  const auth = getAuthContext()

  return JSON.stringify([auth.userId, auth.isSingleMode, getAppLanguage(), getCacheScope()])
}

function dictionaryGuard(signal?: AbortSignal) {
  const scope = dictionaryCacheScope()
  const checkSession = guardRequest(signal)

  return () => {
    if (scope !== dictionaryCacheScope())
      throw new DOMException('Dictionary session changed', 'AbortError')

    checkSession()
  }
}

async function readDictionary<T>(
  guard: () => void,
  load: () => Promise<T>,
  cache: ((value: T) => Promise<void>) | null,
  fallback: () => Promise<T | null>,
  project?: (value: T, changes: WordChanges) => T,
): Promise<T> {
  guard()
  const current = captureCacheRead('dictionary')
  const noChanges = new Map<string, WordChange>()
  const pending = async () => {
    guard()
    const changes = project ? await outboxService.pendingDictionaryWords().catch(() => noChanges) : noChanges
    guard()

    return changes
  }
  const view = (value: T, changes: WordChanges) => project ? project(value, changes) : value

  try {
    const value = await load()
    guard()
    let changes = noChanges
    // Replay cannot remove an edit between validating the snapshot and reading the queue.
    const fresh = await current(guard, async () => {
      changes = await pending()
      await cache?.(value)
    })
    guard()

    if (fresh)
      return view(value, changes)

    const latest = await fallback()
    guard()

    if (latest === null)
      throw new DOMException('Dictionary changed during request', 'AbortError')

    return view(latest, await pending())
  }
  catch (error) {
    guard()

    if (!canUseOfflineFallback(error))
      throw error

    const cached = await fallback()
    guard()

    if (cached === null)
      throw error

    return view(cached, await pending())
  }
}

function paginateOfflineDictionary(words: UserDictItem[], options: DictionaryPageOptions): DictionaryPage {
  const filtered = filterDictionary(words, options)
  const offset = options.offset || 0
  const items = filtered.slice(offset, offset + (options.limit || 50))
  const counts = new Map<number, number>()

  for (const word of words) {
    for (const deckId of word.deckIds)
      counts.set(deckId, (counts.get(deckId) || 0) + 1)
  }

  return {
    items,
    total: filtered.length,
    totalWords: words.length,
    nextOffset: offset + items.length < filtered.length ? offset + items.length : null,
    languages: [...new Set(words.map(word => word.language))],
    deckCounts: [...counts].map(([deckId, count]) => ({ deckId, count })),
  }
}

export class DefaultDictionaryRepository implements IDictionaryRepository {
  async openBookDeck(bookId: number, restart = false) {
    return applyAcl(BookDeckDraftSchema, await api.dictionary.openBookDeck(bookId, restart), 'dictionary.openBookDeck')
  }

  async generateBookDeckWord(
    id: string,
    word: string,
    regenerate = false,
    signal?: AbortSignal,
  ) {
    return applyAcl(BookDeckWordSchema, await api.dictionary.generateBookDeckWord(
      id,
      word,
      regenerate,
      signal,
    ), 'dictionary.generateBookDeckWord')
  }

  async saveBookDeck(
    id: string,
    name: string,
    words: string[],
    updateExisting: boolean,
  ) {
    return this.mutateDictionary(() => api.dictionary.saveBookDeck(
      id,
      name,
      words,
      updateExisting,
    ))
  }

  private async mutateDictionary<T>(mutation: () => Promise<T>, change?: WordChange): Promise<T> {
    const scope = dictionaryCacheScope()
    const owner = getCacheScope()
    const isCurrent = captureQueryScope()
    const result = await mutation()

    if (isCurrent() && scope === dictionaryCacheScope()) {
      if (change && owner)
        await offlineService.commitDictionaryChange(owner, change).catch(() => {})
      else
        await offlineService.invalidateDictionaryCache().catch(() => {})
    }

    return result
  }

  private async changeSelection(mutation: () => Promise<{ success: boolean }>) {
    const guard = dictionaryGuard()

    return outboxService.serializeDictionaryWrite(async () => {
      guard()
      const queued = await outboxService.hasQueuedDictionaryWrites()
      guard()

      if (queued) {
        await outboxService.flush()
        guard()

        if (await outboxService.hasQueuedDictionaryWrites())
          throw Object.assign(new Error('Dictionary changes are waiting to sync'), { code: 'DICTIONARY_SYNC_PENDING' })

        guard()
      }

      const result = await this.mutateDictionary(mutation)
      guard()

      return result
    })
  }

  async candidates(language: string, characters: string) {
    const guard = dictionaryGuard()

    return readDictionary(
      guard,
      async () => applyAcl(z.array(z.object({ id: z.number(), word: z.string() })), await api.dictionary.candidates(language, characters), 'dictionary.candidates()'),
      null,
      () => offlineService.getCharacterCandidates(language, characters),
      (options, changes) => options.filter(({ word }) => changes.get(dictionaryWordKey(word, language, getAppLanguage()))?.type !== 'dictionary.remove'),
    )
  }

  async page(options: DictionaryPageOptions, requestOptions?: ApiRequestOptions): Promise<DictionaryPage> {
    const auth = getAuthContext()

    if (auth.userId === null && !auth.isSingleMode) {
      return {
        items: [],
        total: 0,
        totalWords: 0,
        nextOffset: null,
        languages: [],
        deckCounts: [],
      }
    }

    const guard = dictionaryGuard(requestOptions?.signal)

    return readDictionary(
      guard,
      async () => applyAcl(DictionaryPageSchema, await api.dictionary.page(options, requestOptions), 'dictionary.page()'),
      value => offlineService.saveDictionaryPage(options, value),
      async () => {
        const cached = await offlineService.getDictionaryPage(options)
        guard()

        if (cached)
          return applyAcl(CachedDictionaryPageSchema, cached, 'dictionary.page() [offline]')

        const dictionary = await offlineService.getDictionary()

        if (!dictionary)
          return null

        const words = applyAcl(z.array(UserDictItemSchema), dictionary, 'dictionary.page() [legacy offline]')

        return paginateOfflineDictionary(words, options)
      },
      (page, changes) => projectDictionaryPage(page, options, changes),
    )
  }

  async list(): Promise<UserDictItem[]> {
    const auth = getAuthContext()

    if (auth.userId === null && !auth.isSingleMode)
      return []

    const guard = dictionaryGuard()

    return readDictionary(
      guard,
      async () => applyAcl(z.array(UserDictItemSchema), await api.dictionary.list(), 'dictionary.list()'),
      value => offlineService.saveDictionary(value),
      async () => {
        const cached = await offlineService.getDictionary()

        return cached ? applyAcl(z.array(UserDictItemSchema), cached, 'dictionary.list() [offline]') : null
      },
      projectDictionaryWords,
    )
  }

  async remove(word: string, language: string) {
    const targetLang = getAppLanguage()

    return this.writeWord({ type: 'dictionary.remove', payload: { word, language, targetLang } }, () => api.dictionary.remove(word, language, targetLang), () => outboxService.enqueueDictionaryRemove(word, language, targetLang))
  }

  async saveLocalDictionary(words: UserDictItem[]) {
    await offlineService.saveDictionary(words)
  }

  async getDecks(): Promise<DictDeck[]> {
    const auth = getAuthContext()

    if (auth.userId === null && !auth.isSingleMode)
      return []

    const targetLang = getAppLanguage()

    return readDictionary(
      dictionaryGuard(),
      async () => applyAcl(z.array(DictDeckSchema), await api.dictionary.decks(targetLang), 'dictionary.getDecks()'),
      value => offlineService.saveDecks(value, targetLang),
      async () => {
        const cached = await offlineService.getDecks(targetLang)

        return cached ? applyAcl(z.array(DictDeckSchema), cached, 'dictionary.getDecks() [offline]') : null
      },
    )
  }

  async createDeck(data: { name: string, language: string }) {
    return this.mutateDictionary(() => api.dictionary.createDeck(data))
  }

  async updateDeck(id: number, data: { name: string }) {
    return this.mutateDictionary(() => api.dictionary.updateDeck(id, data))
  }

  async deleteDeck(id: number, mode: 'keep' | 'delete_all' | 'delete_exclusive') {
    return this.changeSelection(() => api.dictionary.deleteDeck(id, mode))
  }

  async saveLocalDecks(decks: DictDeck[]) {
    await offlineService.saveDecks(decks)
  }

  async bulkDelete(ids: WordSelection) {
    return this.changeSelection(() => api.dictionary.bulkDelete(ids))
  }

  async bulkMove(ids: WordSelection, deckIds: number[]) {
    return this.changeSelection(() => api.dictionary.bulkMove(ids, deckIds))
  }

  async getReviewQueue(opts: { lang: string, mode: 'srs' | 'random' | 'deep_dive' | 'cram' | 'match', deckId?: (number | 'all' | 'none')[] | number | 'all' | 'none', difficulty?: string }) {
    const guard = dictionaryGuard()

    return readDictionary(
      guard,
      async () => applyAcl(z.array(UserDictItemSchema), await api.dictionary.getReviewQueue(opts), 'dictionary.getReviewQueue()'),
      null,
      async () => null,
      projectDictionaryWords,
    )
  }

  async get(word: string, language?: string) {
    const guard = dictionaryGuard()

    return readDictionary(
      guard,
      async () => applyAcl(UserDictItemSchema, await api.dictionary.get(word, language), `dictionary.get(${word})`),
      value => offlineService.saveDictionaryWord(value),
      async () => {
        const cached = await offlineService.getDictionaryWord(word, language)

        return cached ? applyAcl(UserDictItemSchema, cached, `dictionary.get(${word}) [offline]`) : null
      },
      (item, changes) => {
        const current = projectDictionaryWord(item, changes)

        if (!current)
          throw Object.assign(new Error('Word not found in user dictionary'), { status: 404, code: 'WORD_NOT_FOUND' })

        return current
      },
    )
  }

  private async writeWord(change: WordChange, send: () => Promise<{ success: boolean }>, enqueue: () => Promise<void>) {
    const guard = dictionaryGuard()
    const key = dictionaryChangeKey(change)

    return outboxService.serializeDictionaryWrite(async () => {
      guard()
      const queue = isEffectivelyOffline() || await outboxService.hasQueuedWord(key).catch(() => false)
      guard()

      if (!queue) {
        try {
          const result = await this.mutateDictionary(send, change)
          guard()

          return result
        }
        catch (error) {
          guard()

          if (!canUseOfflineFallback(error))
            throw error
        }
      }

      await enqueue()
      guard()

      if (!isEffectivelyOffline())
        void outboxService.flush().catch(() => {})

      return { success: true }
    })
  }

  async upsert(item: DictionaryWordSave) {
    const targetLang = getAppLanguage()
    const idempotencyKey = generateIdempotencyKey()
    const send = () => api.dictionary.upsert(item, { idempotencyKey, targetLang })

    if (item.contextOnly)
      return this.mutateDictionary(send)

    return this.writeWord({ type: 'dictionary.upsert', payload: { item, targetLang } }, send, () => outboxService.enqueueDictionaryUpsert(item, targetLang, idempotencyKey))
  }

  async autoFillWord(word: string, lang: string) { return api.dictionary.autoFillWord(word, lang) }
  async generateExamples(word: string, lang: string) { return api.dictionary.generateExamples(word, lang) }
  async generateDeepDive(word: string, lang: string, mode: 'collocations' | 'radicals') { return api.dictionary.generateDeepDive(word, lang, mode) }
  async submitReview(id: number, grade: number) {
    const guard = dictionaryGuard()
    const event = { idempotencyKey: generateIdempotencyKey(), reviewedAt: new Date().toISOString() }

    const queue = isEffectivelyOffline() || await outboxService.hasQueuedReview(id)

    guard()

    if (queue) {
      await outboxService.enqueueDictionaryReview(id, grade, event)

      return { success: true }
    }

    try {
      return await this.mutateDictionary(() => api.dictionary.submitReview(id, grade, event))
    }
    catch (error) {
      guard()

      if (canUseOfflineFallback(error)) {
        await outboxService.enqueueDictionaryReview(id, grade, event)

        return { success: true }
      }

      throw error
    }
  }

  async importCsv(data: ImportCsvRequest) { return this.mutateDictionary(() => api.dictionary.importCsv(data)) }
  async catalog() {
    const raw = await api.dictionary.catalog()

    return applyAcl(z.array(CatalogDeckSchema), raw, 'dictionary.catalog()')
  }

  async catalogWords(deckId: number) {
    const raw = await api.dictionary.catalogWords(deckId)

    return applyAcl(z.array(CatalogWordSchema), raw, `dictionary.catalogWords(${deckId})`)
  }

  async cloneCatalog(id: number) { return this.mutateDictionary(() => api.dictionary.cloneCatalog(id)) }
  async chat(payload: { word: string, language: string, customPromptId?: number, userPromptText?: string }) { return api.dictionary.chat(payload) }
  async promptsList() {
    const raw = await api.dictionary.promptsList()

    return applyAcl(z.array(PromptItemSchema), raw, 'dictionary.promptsList()')
  }

  async promptsCreate(payload: { name: string, prompt: string }) { return api.dictionary.promptsCreate(payload) }
  async promptsUpdate(id: number, payload: { name?: string, prompt?: string }) { return api.dictionary.promptsUpdate(id, payload) }
  async promptsDelete(id: number) { return api.dictionary.promptsDelete(id) }
  async checkPronunciation(word: string, lang: string, audioBlob: Blob) { return api.dictionary.checkPronunciation(word, lang, audioBlob) }
}

export const dictionaryRepository: IDictionaryRepository = new DefaultDictionaryRepository()
