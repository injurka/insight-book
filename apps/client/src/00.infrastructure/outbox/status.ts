import type { HighlightCreatePayload, OutboxMutationRecord, OutboxMutationType } from '~/00.infrastructure/database/outbox-schema'
import { ref, shallowRef } from 'vue'
import { offlineDb } from '~/00.infrastructure/database/offline-db'
import { getCacheScope } from '~/00.infrastructure/database/offline.service'
import { captureQueryScope } from '~/01.shared/lib/query-keys'

export const failedByType = ref(new Map<OutboxMutationType, number>())
export const failedOutboxCount = ref(0)
export const legacyDictionaryCount = ref(0)
export const conflictedChangesCount = ref(0)
export const conflictedHighlightDrafts = shallowRef<Array<HighlightCreatePayload['data'] & { id: number }>>([])
export const pendingOutboxCount = ref(0)
export const isOutboxSyncing = ref(false)
let generation = 0

export function lacksTargetLanguage(record: OutboxMutationRecord): record is OutboxMutationRecord<'dictionary.remove' | 'dictionary.upsert'> {
  return (record.type === 'dictionary.upsert' || record.type === 'dictionary.remove')
    && !record.payload.targetLang
}

export async function refreshPendingCountForScope(scope: string | null): Promise<number> {
  if (!scope) {
    generation++
    failedByType.value.clear()
    failedOutboxCount.value = 0
    legacyDictionaryCount.value = 0
    conflictedChangesCount.value = 0
    conflictedHighlightDrafts.value = []
    pendingOutboxCount.value = 0

    return 0
  }

  const isCurrent = captureQueryScope()
  const revision = generation

  try {
    const count = await offlineDb.outboxMutations
      .where('[scope+status]')
      .equals([scope, 'pending'])
      .count()
    const failed = await offlineDb.outboxMutations.where('[scope+status]')
      .equals([scope, 'failed'])
      .filter(row => row.type !== 'activity.heartbeat')
      .toArray()

    if (revision !== generation || scope !== getCacheScope() || !isCurrent())
      return pendingOutboxCount.value

    const counts = new Map<OutboxMutationType, number>()

    for (const { type } of failed)
      counts.set(type, (counts.get(type) ?? 0) + 1)

    failedByType.value = counts
    failedOutboxCount.value = failed.length
    legacyDictionaryCount.value = failed.filter(lacksTargetLanguage).length
    conflictedChangesCount.value = failed.filter(row => row.conflictedChange).length
    conflictedHighlightDrafts.value = failed.flatMap((row) => {
      if (row.id === undefined || row.type !== 'highlights.create' || !row.payload.legacyConflict)
        return []

      return [{ ...row.payload.data, ...row.payload.pendingEdits, id: row.id }]
    })
    pendingOutboxCount.value = count

    return count
  }
  catch {
    return pendingOutboxCount.value
  }
}
