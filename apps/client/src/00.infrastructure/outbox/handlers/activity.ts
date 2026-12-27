import type { HeartbeatPayload, OutboxMutationRecord } from '~/00.infrastructure/database/outbox-schema'
import { offlineDb } from '~/00.infrastructure/database/offline-db'
import { getCacheScope } from '~/00.infrastructure/database/offline.service'
import { api } from '~/00.infrastructure/http/api.service'
import { resolveIdempotencyKey } from '~/00.infrastructure/outbox/queue'
import { refreshPendingCountForScope } from '~/00.infrastructure/outbox/status'

export async function replayHeartbeat(record: OutboxMutationRecord<'activity.heartbeat'>) {
  await api.activity.sendHeartbeat(record.payload, { idempotencyKey: resolveIdempotencyKey(record) })
}

export const activityQueue = {
  async enqueueHeartbeat(payload: HeartbeatPayload, idempotencyKey: string) {
    const scope = getCacheScope()

    if (!scope)
      throw new Error('No active account for heartbeat')

    const now = Date.now()
    await offlineDb.outboxMutations.add({
      scope,
      type: 'activity.heartbeat',
      dedupeKey: idempotencyKey,
      idempotencyKey,
      payload,
      status: 'pending',
      attempts: 0,
      nextRetryAt: 0,
      createdAt: now,
      updatedAt: now,
    })
    await refreshPendingCountForScope(scope)
  },
}
