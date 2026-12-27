import type { DictionaryRemovePayload, DictionaryReviewPayload, DictionaryUpsertPayload, OutboxMutationRecord } from '~/00.infrastructure/database/outbox-schema'
import type { UserDictItem } from '~/01.shared/types/models'
import { offlineDb } from '~/00.infrastructure/database/offline-db'
import { getAppLanguage, getCacheScope, offlineService } from '~/00.infrastructure/database/offline.service'
import { api } from '~/00.infrastructure/http/api.service'
import { deletePendingByDedupeKey, generateIdempotencyKey, resolveIdempotencyKey, upsertCoalescedMutation } from '~/00.infrastructure/outbox/queue'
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
      await api.dictionary.remove(payload.word, payload.language, payload.targetLang)
      break
    }
  }

  await offlineService.invalidateDictionaryCache(record.scope).catch(() => {})
}

export const dictionaryQueue = {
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
    const scope = getCacheScope()

    if (!scope)
      throw new Error('No active account for pending changes')

    const lang = (item.language || 'en').toLowerCase()
    const wordKey = (item.word || '').trim().toLowerCase()
    await offlineDb.transaction('rw', offlineDb.outboxMutations, async () => {
      await deletePendingByDedupeKey(scope, `dictionary.remove:${targetLang}:${lang}:${wordKey}`)

      const payload: DictionaryUpsertPayload = { item, targetLang }
      await upsertCoalescedMutation(
        scope,
        `dictionary.upsert:${targetLang}:${lang}:${wordKey}`,
        { type: 'dictionary.upsert', payload },
        idempotencyKey,
      )
    })
  },

  async enqueueDictionaryRemove(word: string, language: string, targetLang = getAppLanguage()): Promise<void> {
    const scope = getCacheScope()

    if (!scope)
      throw new Error('No active account for pending changes')

    const lang = language.toLowerCase()
    const wordKey = word.trim().toLowerCase()
    await offlineDb.transaction('rw', offlineDb.outboxMutations, async () => {
      await deletePendingByDedupeKey(scope, `dictionary.upsert:${targetLang}:${lang}:${wordKey}`)

      const payload: DictionaryRemovePayload = { word, language, targetLang }
      await upsertCoalescedMutation(scope, `dictionary.remove:${targetLang}:${lang}:${wordKey}`, { type: 'dictionary.remove', payload })
    })
  },
}
