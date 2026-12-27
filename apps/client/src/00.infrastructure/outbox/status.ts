import type { OutboxMutationRecord, OutboxMutationType } from '~/00.infrastructure/database/outbox-schema'
import { ref } from 'vue'
import { offlineDb } from '~/00.infrastructure/database/offline-db'
import { getCacheScope } from '~/00.infrastructure/database/offline.service'

export const failedByType = ref(new Map<OutboxMutationType, number>())
export const failedOutboxCount = ref(0)
export const legacyDictionaryCount = ref(0)
export const conflictedChangesCount = ref(0)
export const pendingOutboxCount = ref(0)
export const isOutboxSyncing = ref(false)

export function lacksTargetLanguage(record: OutboxMutationRecord): record is OutboxMutationRecord<'dictionary.remove' | 'dictionary.upsert'> {
  return (record.type === 'dictionary.upsert' || record.type === 'dictionary.remove')
    && !record.payload.targetLang
}

export async function refreshPendingCountForScope(scope: string | null): Promise<number> {
  if (!scope) {
    failedByType.value.clear()
    failedOutboxCount.value = 0
    legacyDictionaryCount.value = 0
    conflictedChangesCount.value = 0
    pendingOutboxCount.value = 0

    return 0
  }

  try {
    const count = await offlineDb.outboxMutations
      .where('[scope+status]')
      .equals([scope, 'pending'])
      .count()
    const failed = await offlineDb.outboxMutations.where('[scope+status]')
      .equals([scope, 'failed'])
      .filter(row => row.type !== 'activity.heartbeat')
      .toArray()

    if (scope !== getCacheScope())
      return pendingOutboxCount.value

    const counts = new Map<OutboxMutationType, number>()

    for (const { type } of failed)
      counts.set(type, (counts.get(type) ?? 0) + 1)

    failedByType.value = counts
    failedOutboxCount.value = failed.length
    legacyDictionaryCount.value = failed.filter(lacksTargetLanguage).length
    conflictedChangesCount.value = failed.filter(row => row.conflictedChange).length
    pendingOutboxCount.value = count

    return count
  }
  catch {
    return pendingOutboxCount.value
  }
}
