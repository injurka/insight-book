import type { WordChange } from './dictionary-changes'
import type { DictDeck, UserDictItem } from '~/01.shared/types/models'
import type { DictionaryPage, DictionaryPageOptions } from '~/01.shared/types/schemas/dictionary.schema'
import { z } from 'zod'
import { getAppLanguage, getCacheScope, runWithQuotaRecovery, safeRead } from './cache-context'
import { advanceCacheRevision } from './cache-revision'
import { dictionaryChangeKey, dictionaryWordKey, projectDictionaryPage, projectDictionaryWord, projectDictionaryWords } from './dictionary-changes'
import { cloneForStorage, estimateValueBytes, offlineDb } from './offline-db'

const cachedFilters = z.object({
  language: z.string().optional(),
  decks: z.string().optional(),
  difficulties: z.string().optional(),
  statuses: z.string().optional(),
  search: z.string().optional(),
})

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
  const matches = new Map<string, UserDictItem>()

  const isMatch = (item?: UserDictItem) => matchesDictionaryWord(
    item,
    word,
    language,
    targetLang,
  )
  const collect = (item?: UserDictItem) => {
    if (item && isMatch(item))
      matches.set(item.language, item)
  }
  snapshotRow?.words.forEach(collect)
  directRows.forEach(row => collect(row?.item))

  // Opening the dictionary only caches pages. A deep link must still distinguish homographs.
  if (!language || !matches.size) {
    const pages = await offlineDb.dictionaryPages.where('[scope+targetLang]').equals([scope, targetLang]).filter(row => row.page.items.some(isMatch)).sortBy('updatedAt')

    for (const { page } of pages)
      page.items.forEach(collect)
  }

  if (scope !== getCacheScope() || targetLang !== getAppLanguage())
    return null

  return matches.size === 1 ? [...matches.values()][0] : null
}

export const dictionaryCache = {
  /** A replay can finish before the next connection loss. Keep other pages available on disk. */
  async commitDictionaryChange(scope: string, change: WordChange) {
    const target = change.payload.targetLang

    if (!target)
      return

    const key = dictionaryChangeKey(change)
    const changes = new Map([[key, change]])
    const matches = (word: UserDictItem) => dictionaryWordKey(word.word, word.language, word.targetLanguage) === key
    const { dictionarySnapshots, dictionaryWords, dictionaryPages } = offlineDb
    await offlineDb.transaction('rw', [dictionarySnapshots, dictionaryWords, dictionaryPages, offlineDb.cacheRevisions], async () => {
      await advanceCacheRevision(scope, 'dictionary')
      const snapshot = await dictionarySnapshots.get([scope, target])

      if (snapshot?.words.some(matches)) {
        const words = projectDictionaryWords(snapshot.words, changes)
        await dictionarySnapshots.update([scope, target], { words, sizeBytes: estimateValueBytes(words) })
      }

      const word = change.type === 'dictionary.upsert' ? change.payload.item.word : change.payload.word
      const rows = await dictionaryWords.where('[scope+targetLang+word]').equals([scope, target, word ?? '']).toArray()

      for (const row of rows.filter(row => matches(row.item))) {
        const item = projectDictionaryWord(row.item, changes)

        if (item)
          await dictionaryWords.put({ ...row, item, sizeBytes: estimateValueBytes(item) })
        else
          await dictionaryWords.delete([scope, target, row.language, row.word])
      }

      await dictionaryPages.where('[scope+targetLang]').equals([scope, target]).and(row => row.page.items.some(matches)).modify((row) => {
        const filters = cachedFilters.parse(JSON.parse(row.optionsKey))
        row.page = projectDictionaryPage(row.page, filters, changes)
        row.sizeBytes = estimateValueBytes(row.page)
      })
    })
  },

  async invalidateDictionaryCache(scope = getCacheScope()) {
    if (!scope)
      return

    await offlineDb.transaction('rw', [offlineDb.dictionaryWords, offlineDb.dictionaryPages, offlineDb.dictionarySnapshots, offlineDb.cacheRevisions], async () => {
      await advanceCacheRevision(scope, 'dictionary')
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
}
