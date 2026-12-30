import type { WordChange } from '~/00.infrastructure/database/dictionary-changes'
import type { DictionaryReviewPayload, OutboxMutationRecord } from '~/00.infrastructure/database/outbox-schema'
import type { UserDictItem } from '~/01.shared/types/models'
import { dictionaryChangeKey } from '~/00.infrastructure/database/dictionary-changes'
import { offlineDb } from '~/00.infrastructure/database/offline-db'
import { getAppLanguage, getCacheScope, offlineService } from '~/00.infrastructure/database/offline.service'
import { api } from '~/00.infrastructure/http/api.service'
import { generateIdempotencyKey, matchingRevision, resolveIdempotencyKey, serializeWrite, upsertCoalescedMutation } from '~/00.infrastructure/outbox/queue'
import { replayDeletion } from '~/00.infrastructure/outbox/retry'
import { refreshPendingCountForScope } from '~/00.infrastructure/outbox/status'

export async function replayDictionary(record: OutboxMutationRecord<'dictionary.submitReview' | 'dictionary.remove' | 'dictionary.upsert'>) {
  switch (record.type) {
    case 'dictionary.submitReview': {
      const payload = record.payload
      await api.dictionary.submitReview(payload.wordId, payload.grade, { idempotencyKey: resolveIdempotencyKey(record), reviewedAt: payload.reviewedAt ?? new Date(record.createdAt).toISOString() })
      break
    }
    case 'dictionary.upsert': {
      const payload = record.payload
      await api.dictionary.upsert(payload.item, { idempotencyKey: resolveIdempotencyKey(record), targetLang: payload.targetLang })
      break
    }
    case 'dictionary.remove': {
      const payload = record.payload
      await replayDeletion(record, () => api.dictionary.remove(payload.word, payload.language, payload.targetLang))
      break
    }
  }

  if (record.type === 'dictionary.submitReview') {
    await offlineService.invalidateDictionaryCache(record.scope).catch(() => {})

    return
  }

  // A newer save may have superseded a deletion while its HTTP request was in flight.
  const { outboxMutations, dictionarySnapshots, dictionaryWords, dictionaryPages } = offlineDb
  await offlineDb.transaction('rw', [outboxMutations, dictionarySnapshots, dictionaryWords, dictionaryPages, offlineDb.cacheRevisions], async () => {
    if (await matchingRevision(record).count())
      await offlineService.commitDictionaryChange(record.scope, record)
  }).catch(() => {})
}

function isWordChange(row: OutboxMutationRecord): row is OutboxMutationRecord<'dictionary.remove' | 'dictionary.upsert'> {
  return row.type === 'dictionary.upsert' || row.type === 'dictionary.remove'
}

function queuedWords(scope: string, key?: string) {
  // Older dedupe keys used lowercase spelling. Only the original payload identifies the card.
  return offlineDb.outboxMutations.where('scope').equals(scope).filter(row => isWordChange(row) && (!key || dictionaryChangeKey(row) === key))
}

async function enqueueWord(change: WordChange, idempotencyKey?: string) {
  const scope = getCacheScope()

  if (!scope)
    throw new Error('No active account for pending changes')

  const key = dictionaryChangeKey(change)
  const dedupeKey = `${change.type}:${key}`
  await offlineDb.transaction('rw', offlineDb.outboxMutations, async () => {
    const previous = await queuedWords(scope, key).and(row => row.status === 'pending').first()

    if (previous?.type === 'dictionary.upsert' && change.type === 'dictionary.upsert')
      change.payload.item = { ...previous.payload.item, ...change.payload.item }

    if (previous?.id !== undefined && previous.dedupeKey !== dedupeKey)
      await offlineDb.outboxMutations.delete(previous.id)

    await upsertCoalescedMutation(
      scope,
      dedupeKey,
      change,
      idempotencyKey,
    )
  })
}

export const dictionaryQueue = {
  // A filtered batch can affect any card. Serialize the queue check and HTTP attempt per owner.
  serializeDictionaryWrite<T>(write: () => Promise<T>) {
    return serializeWrite(`dictionary:${getCacheScope()}`, write)
  },

  async hasQueuedDictionaryWrites() {
    const scope = getCacheScope()

    return !!scope && !!await queuedWords(scope).first()
  },

  async pendingDictionaryWords() {
    const scope = getCacheScope()
    const language = getAppLanguage()
    const changes = new Map<string, WordChange>()

    if (scope) {
      const rows = await queuedWords(scope).toArray()

      for (const row of rows) {
        if (isWordChange(row) && row.payload.targetLang === language)
          changes.set(dictionaryChangeKey(row), row)
      }
    }

    return changes
  },

  async hasQueuedWord(key: string) {
    const scope = getCacheScope()

    if (!scope)
      return false

    return !!await queuedWords(scope, key).first()
  },

  async hasQueuedReview(wordId: number) {
    const scope = getCacheScope()

    if (!scope)
      return false

    return !!await offlineDb.outboxMutations.where('[scope+dedupeKey]')
      .between([scope, `dictionary.review:${wordId}:`], [scope, `dictionary.review:${wordId}:\uFFFF`])
      .first()
      .catch(() => undefined) // IndexedDB may be unavailable in an otherwise online browser.
  },

  async enqueueDictionaryReview(wordId: number, grade: number, event = { idempotencyKey: generateIdempotencyKey(), reviewedAt: new Date().toISOString() }): Promise<void> {
    const scope = getCacheScope()

    if (!scope)
      throw new Error('No active account for pending changes')

    const now = Date.now()
    const payload: DictionaryReviewPayload = { wordId, grade, reviewedAt: event.reviewedAt }

    await offlineDb.outboxMutations.add({
      scope,
      type: 'dictionary.submitReview',
      dedupeKey: `dictionary.review:${wordId}:${now}:${Math.random().toString(36).slice(2, 7)}`,
      idempotencyKey: event.idempotencyKey,
      payload,
      status: 'pending',
      attempts: 0,
      nextRetryAt: 0,
      createdAt: now,
      updatedAt: now,
    })

    await refreshPendingCountForScope(scope)
  },

  async enqueueDictionaryUpsert(item: Partial<UserDictItem>, targetLang = getAppLanguage(), idempotencyKey = generateIdempotencyKey()): Promise<void> {
    await enqueueWord({ type: 'dictionary.upsert', payload: { item, targetLang } }, idempotencyKey)
  },

  async enqueueDictionaryRemove(word: string, language: string, targetLang = getAppLanguage()): Promise<void> {
    await enqueueWord({ type: 'dictionary.remove', payload: { word, language, targetLang } })
  },
}
