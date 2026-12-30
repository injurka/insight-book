import type { OutboxChange } from './outbox-schema'
import type { UserDictItem } from '~/01.shared/types/models'
import type { DictionaryPage, DictionaryPageOptions } from '~/01.shared/types/schemas/dictionary.schema'
import { UpsertUserDictRequestSchema } from '@injurka/insight-book-contracts'
import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { filterDictionary } from '~/01.shared/lib/filter-dictionary'
import { UserDictItemSchema } from '~/01.shared/types/schemas/dictionary.schema'

export type WordChange = OutboxChange<'dictionary.upsert' | 'dictionary.remove'>
export type WordChanges = ReadonlyMap<string, WordChange>

/** The server normalizes language codes and compares the original spelling, including case. */
export function dictionaryWordKey(word: string, language: string, targetLang: string) {
  return JSON.stringify([normalizeLanguageCode(targetLang), normalizeLanguageCode(language), word])
}

export function dictionaryChangeKey(change: WordChange) {
  const item = change.type === 'dictionary.upsert' ? change.payload.item : change.payload

  return dictionaryWordKey(item.word ?? '', item.language || 'en', change.payload.targetLang ?? '')
}

export function projectDictionaryWord(item: UserDictItem, changes: WordChanges) {
  const change = changes.get(dictionaryWordKey(item.word, item.language, item.targetLanguage))

  if (!change)
    return item

  if (change.type === 'dictionary.remove')
    return null

  // Keep the server ID, timestamps and learning state even if the form submitted a full old card.
  const patch = UpsertUserDictRequestSchema.safeParse(change.payload.item)

  if (!patch.success)
    return item

  return UserDictItemSchema.parse({ ...item, ...patch.data, language: item.language })
}

export function projectDictionaryWords(words: UserDictItem[], changes: WordChanges) {
  if (!changes.size)
    return words

  return words.flatMap(word => projectDictionaryWord(word, changes) ?? [])
}

function retainPageCursor(page: DictionaryPage, items: UserDictItem[]) {
  const last = page.items.at(-1)

  if (!page.nextCursor && last && page.nextOffset !== null && last.id !== items.at(-1)?.id)
    return { nextCursor: { id: last.id, updatedAt: last.updatedAt } }
}

export function projectDictionaryPage(page: DictionaryPage, options: DictionaryPageOptions, changes: WordChanges): DictionaryPage {
  if (!changes.size)
    return page

  const counts = new Map(page.deckCounts.map(({ deckId, count }) => [deckId, count]))
  const items: UserDictItem[] = []
  let removed = 0

  for (const original of page.items) {
    const word = projectDictionaryWord(original, changes)

    if (word === original) {
      items.push(word)
      continue
    }

    for (const id of original.deckIds)
      counts.set(id, (counts.get(id) ?? 1) - 1)

    if (!word) {
      removed++
      continue
    }

    for (const id of word.deckIds)
      counts.set(id, (counts.get(id) ?? 0) + 1)

    items.push(...filterDictionary([word], options))
  }

  return {
    ...page,
    ...retainPageCursor(page, items),
    items,
    total: page.total - page.items.length + items.length,
    totalWords: page.totalWords - removed,
    deckCounts: [...counts].filter(([, count]) => count > 0).map(([deckId, count]) => ({ deckId, count })),
  }
}
