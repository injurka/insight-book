import type { ImportCsvRequest, WordSelection } from '@injurka/insight-book-contracts'
import type { ApiRequestOptions } from '~/01.shared/services/api.service'
import type {
  CatalogDeck,
  CatalogWord,
  DictDeck,
  DictionaryWordSave,
  GeneratedWordExamples,
  PromptItem,
  UserDictItem,
  WordAutoFillResponse,
} from '~/01.shared/types/models'
import type { BookDeckDraft, BookDeckWord } from '~/01.shared/types/schemas/book-deck.schema'
import type { DictionaryPage, DictionaryPageOptions } from '~/01.shared/types/schemas/dictionary.schema'
import { z } from 'zod'
import { applyAcl } from '~/01.shared/lib/acl'
import { getAuthContext } from '~/01.shared/lib/auth-context'
import { filterDictionary } from '~/01.shared/lib/filter-dictionary'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { api } from '~/01.shared/services/api.service'
import { offlineService } from '~/01.shared/services/offline.service'
import { generateIdempotencyKey, outboxService } from '~/01.shared/services/outbox.service'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { BookDeckDraftSchema, BookDeckWordSchema } from '~/01.shared/types/schemas/book-deck.schema'
import { CatalogDeckSchema, CatalogWordSchema, DictDeckSchema, DictionaryPageSchema, PromptItemSchema, UserDictItemSchema } from '~/01.shared/types/schemas/dictionary.schema'

export interface IDictionaryRepository {
  openBookDeck: (bookId: number, restart?: boolean) => Promise<BookDeckDraft>
  generateBookDeckWord: (id: string, word: string, regenerate?: boolean, signal?: AbortSignal) => Promise<BookDeckWord>
  saveBookDeck: (id: string, name: string, words: string[], updateExisting: boolean) => Promise<{ deckId: number }>

  candidates: (language: string, characters: string) => Promise<{ id: number, word: string }[]>
  page: (options: DictionaryPageOptions, requestOptions?: ApiRequestOptions) => Promise<DictionaryPage>
  list: () => Promise<UserDictItem[]>
  remove: (word: string, language: string) => Promise<{ success: boolean }>
  saveLocalDictionary: (words: UserDictItem[]) => Promise<void>

  getDecks: () => Promise<DictDeck[]>
  createDeck: (data: { name: string, language: string }) => Promise<DictDeck>
  updateDeck: (id: number, data: { name: string }) => Promise<{ success: boolean }>
  deleteDeck: (id: number, mode: 'keep' | 'delete_all' | 'delete_exclusive') => Promise<{ success: boolean }>
  saveLocalDecks: (decks: DictDeck[]) => Promise<void>

  bulkDelete: (ids: WordSelection) => Promise<{ success: boolean }>
  bulkMove: (ids: WordSelection, deckIds: number[]) => Promise<{ success: boolean }>
  getReviewQueue: (opts: { lang: string, mode: 'srs' | 'random' | 'deep_dive' | 'cram' | 'match', deckId?: (number | 'all' | 'none')[] | number | 'all' | 'none', difficulty?: string }) => Promise<UserDictItem[]>
  get: (word: string, language?: string) => Promise<UserDictItem>
  upsert: (item: DictionaryWordSave) => Promise<{ success: boolean }>
  autoFillWord: (word: string, lang: string) => Promise<WordAutoFillResponse>
  generateExamples: (word: string, lang: string) => Promise<GeneratedWordExamples>
  generateDeepDive: (word: string, lang: string, mode: 'collocations' | 'radicals') => Promise<unknown>
  submitReview: (id: number, grade: number) => Promise<{ success: boolean }>
  importCsv: (data: ImportCsvRequest) => Promise<{ success: boolean }>
  catalog: () => Promise<CatalogDeck[]>
  catalogWords: (deckId: number) => Promise<CatalogWord[]>
  cloneCatalog: (id: number) => Promise<{ success: boolean, deckId: number }>
  chat: (payload: { word: string, language: string, customPromptId?: number, userPromptText?: string }) => Promise<{ response: string }>
  promptsList: () => Promise<PromptItem[]>
  promptsCreate: (payload: { name: string, prompt: string }) => Promise<PromptItem>
  promptsUpdate: (id: number, payload: { name?: string, prompt?: string }) => Promise<PromptItem>
  promptsDelete: (id: number) => Promise<{ success: boolean }>
  checkPronunciation: (word: string, lang: string, audioBlob: Blob) => Promise<{ score: number, heardText: string, heardPhonetic?: string, mistakeAnalysis?: string }>
}

function dictionaryCacheScope() {
  const auth = getAuthContext()
  const settings = useGlobalSettingsStore()

  return JSON.stringify([auth.userId ?? undefined, auth.isSingleMode, settings.appLanguage])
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

  private async mutateDictionary<T>(mutation: () => Promise<T>): Promise<T> {
    const scope = dictionaryCacheScope()
    const result = await mutation()

    if (scope === dictionaryCacheScope())
      await offlineService.invalidateDictionaryCache().catch(() => {})

    return result
  }

  async candidates(language: string, characters: string) {
    const scope = dictionaryCacheScope()

    try {
      const result = await api.dictionary.candidates(language, characters)

      if (scope !== dictionaryCacheScope())
        return []

      return applyAcl(z.array(z.object({ id: z.number(), word: z.string() })), result, 'dictionary.candidates()')
    }
    catch (error) {
      if (scope !== dictionaryCacheScope() || !canUseOfflineFallback(error))
        throw error

      const result = await offlineService.getCharacterCandidates(language, characters)

      return scope === dictionaryCacheScope() ? result : []
    }
  }

  async page(options: DictionaryPageOptions, requestOptions?: ApiRequestOptions): Promise<DictionaryPage> {
    const scope = dictionaryCacheScope()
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

    try {
      const raw = await api.dictionary.page(options, requestOptions)
      const data = applyAcl(DictionaryPageSchema, raw, 'dictionary.page()')

      if (scope !== dictionaryCacheScope())
        throw new Error('Dictionary session changed')

      await offlineService.saveDictionaryPage(options, data).catch(() => {})

      return data
    }
    catch (error) {
      if (scope !== dictionaryCacheScope() || !canUseOfflineFallback(error))
        throw error

      const cached = await offlineService.getDictionaryPage(options)

      if (cached)
        return applyAcl(DictionaryPageSchema, cached, 'dictionary.page() [offline]')

      const dictionary = await offlineService.getDictionary()

      if (dictionary) {
        const words = applyAcl(z.array(UserDictItemSchema), dictionary, 'dictionary.page() [legacy offline]')

        return paginateOfflineDictionary(words, options)
      }

      throw error
    }
  }

  async list(): Promise<UserDictItem[]> {
    const auth = getAuthContext()

    if (auth.userId === null && !auth.isSingleMode)
      return []

    try {
      const raw = await api.dictionary.list()
      const data = applyAcl(z.array(UserDictItemSchema), raw, 'dictionary.list()')
      await offlineService.saveDictionary(data).catch(() => {})

      return data
    }
    catch (error) {
      if (!canUseOfflineFallback(error))
        throw error

      const offlineData = await offlineService.getDictionary()

      if (offlineData)
        return applyAcl(z.array(UserDictItemSchema), offlineData, 'dictionary.list() [offline]')

      throw error
    }
  }

  async remove(word: string, language: string) {
    const account = getAuthContext().userId
    const targetLang = useGlobalSettingsStore().appLanguage

    if (isEffectivelyOffline()) {
      await outboxService.enqueueDictionaryRemove(word, language, targetLang)
      await offlineService.invalidateDictionaryCache().catch(() => {})

      return { success: true }
    }

    try {
      return await this.mutateDictionary(() => api.dictionary.remove(word, language, targetLang))
    }
    catch (error) {
      if (account === getAuthContext().userId && canUseOfflineFallback(error)) {
        await outboxService.enqueueDictionaryRemove(word, language, targetLang)
        await offlineService.invalidateDictionaryCache().catch(() => {})

        return { success: true }
      }

      throw error
    }
  }

  async saveLocalDictionary(words: UserDictItem[]) {
    await offlineService.saveDictionary(words)
  }

  async getDecks(): Promise<DictDeck[]> {
    const auth = getAuthContext()

    if (auth.userId === null && !auth.isSingleMode)
      return []

    const scope = dictionaryCacheScope()
    const targetLang = useGlobalSettingsStore().appLanguage

    try {
      const raw = await api.dictionary.decks(targetLang)
      const data = applyAcl(z.array(DictDeckSchema), raw, 'dictionary.getDecks()')

      if (scope === dictionaryCacheScope())
        await offlineService.saveDecks(data, targetLang).catch(() => {})

      return data
    }
    catch (error) {
      if (!canUseOfflineFallback(error))
        throw error

      const offlineData = await offlineService.getDecks(targetLang)

      if (offlineData)
        return applyAcl(z.array(DictDeckSchema), offlineData, 'dictionary.getDecks() [offline]')

      throw error
    }
  }

  async createDeck(data: { name: string, language: string }) {
    return this.mutateDictionary(() => api.dictionary.createDeck(data))
  }

  async updateDeck(id: number, data: { name: string }) {
    return this.mutateDictionary(() => api.dictionary.updateDeck(id, data))
  }

  async deleteDeck(id: number, mode: 'keep' | 'delete_all' | 'delete_exclusive') {
    return this.mutateDictionary(() => api.dictionary.deleteDeck(id, mode))
  }

  async saveLocalDecks(decks: DictDeck[]) {
    await offlineService.saveDecks(decks)
  }

  async bulkDelete(ids: WordSelection) {
    return this.mutateDictionary(() => api.dictionary.bulkDelete(ids))
  }

  async bulkMove(ids: WordSelection, deckIds: number[]) {
    return this.mutateDictionary(() => api.dictionary.bulkMove(ids, deckIds))
  }

  async getReviewQueue(opts: { lang: string, mode: 'srs' | 'random' | 'deep_dive' | 'cram' | 'match', deckId?: (number | 'all' | 'none')[] | number | 'all' | 'none', difficulty?: string }) {
    const raw = await api.dictionary.getReviewQueue(opts)

    return applyAcl(z.array(UserDictItemSchema), raw, 'dictionary.getReviewQueue()')
  }

  async get(word: string, language?: string) {
    const scope = dictionaryCacheScope()

    try {
      const raw = await api.dictionary.get(word, language)
      const item = applyAcl(UserDictItemSchema, raw, `dictionary.get(${word})`)

      if (scope !== dictionaryCacheScope())
        throw new Error('Dictionary session changed')

      await offlineService.saveDictionaryWord(item).catch(() => {})

      return item
    }
    catch (error) {
      if (scope !== dictionaryCacheScope() || !canUseOfflineFallback(error))
        throw error

      const cached = await offlineService.getDictionaryWord(word, language)

      if (cached)
        return applyAcl(UserDictItemSchema, cached, `dictionary.get(${word}) [offline]`)

      throw error
    }
  }

  async upsert(item: DictionaryWordSave) {
    const account = getAuthContext().userId
    const targetLang = useGlobalSettingsStore().appLanguage
    const idempotencyKey = generateIdempotencyKey()

    if (item.contextOnly)
      return this.mutateDictionary(() => api.dictionary.upsert(item, { idempotencyKey, targetLang }))

    if (isEffectivelyOffline()) {
      await outboxService.enqueueDictionaryUpsert(item, targetLang, idempotencyKey)
      await offlineService.invalidateDictionaryCache().catch(() => {})

      return { success: true }
    }

    try {
      return await this.mutateDictionary(() => api.dictionary.upsert(item, { idempotencyKey, targetLang }))
    }
    catch (error) {
      if (account === getAuthContext().userId && canUseOfflineFallback(error)) {
        await outboxService.enqueueDictionaryUpsert(item, targetLang, idempotencyKey)
        await offlineService.invalidateDictionaryCache().catch(() => {})

        return { success: true }
      }

      throw error
    }
  }

  async autoFillWord(word: string, lang: string) { return api.dictionary.autoFillWord(word, lang) }
  async generateExamples(word: string, lang: string) { return api.dictionary.generateExamples(word, lang) }
  async generateDeepDive(word: string, lang: string, mode: 'collocations' | 'radicals') { return api.dictionary.generateDeepDive(word, lang, mode) }
  async submitReview(id: number, grade: number) {
    const account = getAuthContext().userId
    const event = { idempotencyKey: generateIdempotencyKey(), reviewedAt: new Date().toISOString() }

    const queue = isEffectivelyOffline() || await outboxService.hasQueuedReview(id)

    if (getAuthContext().userId !== account)
      throw new Error('Dictionary session changed')

    if (queue) {
      await outboxService.enqueueDictionaryReview(id, grade, event)

      return { success: true }
    }

    try {
      return await this.mutateDictionary(() => api.dictionary.submitReview(id, grade, event))
    }
    catch (error) {
      if (account === getAuthContext().userId && canUseOfflineFallback(error)) {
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
