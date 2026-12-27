import type { DictDeck, UserDictItem } from '~/01.shared/types/models'
import type { DictionaryPage, DictionaryPageOptions } from '~/01.shared/types/schemas/dictionary.schema'
import { getAppLanguage, getCacheScope, runWithQuotaRecovery, safeRead } from './cache-context'
import { cloneForStorage, estimateValueBytes, offlineDb } from './offline-db'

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

export const dictionaryCache = {
  async invalidateDictionaryCache(scope = getCacheScope()) {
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
}
