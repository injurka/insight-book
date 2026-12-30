import type { OutboxChange, OutboxMutationRecord } from '~/00.infrastructure/database/outbox-schema'
import { cloneForStorage, offlineDb } from '~/00.infrastructure/database/offline-db'
import { refreshPendingCountForScope } from '~/00.infrastructure/outbox/status'

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    return crypto.randomUUID()

  return `ob-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
}

export function resolveIdempotencyKey(record: OutboxMutationRecord): string {
  if (record.idempotencyKey)
    return record.idempotencyKey

  return `ob-rec-${record.id ?? 'x'}-${record.createdAt}`
}

export async function upsertCoalescedMutation(
  scope: string,
  dedupeKey: string,
  change: OutboxChange,
  idempotencyKey = generateIdempotencyKey(),
  createStarted = false,
): Promise<void> {
  const now = Date.now()
  const existing = await offlineDb.outboxMutations
    .where('[scope+dedupeKey]')
    .equals([scope, dedupeKey])
    .filter(item => item.status === 'pending')
    .first()

  if (existing?.id !== undefined) {
    await offlineDb.outboxMutations.update(existing.id, {
      payload: cloneForStorage(change.payload),
      idempotencyKey: change.type === 'highlights.create' ? resolveIdempotencyKey(existing) : idempotencyKey,
      updatedAt: now,
      nextRetryAt: 0,
      attempts: 0,
      revision: (existing.revision ?? 0) + 1,
    })
  }
  else {
    await offlineDb.outboxMutations.add({
      scope,
      ...cloneForStorage(change),
      dedupeKey,
      idempotencyKey,
      createStarted,
      status: 'pending',
      attempts: 0,
      nextRetryAt: 0,
      createdAt: now,
      updatedAt: now,
    })
  }

  await refreshPendingCountForScope(scope)
}

export async function deletePendingByDedupeKey(scope: string, dedupeKey: string): Promise<number> {
  const count = await offlineDb.outboxMutations
    .where('[scope+dedupeKey]')
    .equals([scope, dedupeKey])
    .filter(item => item.status === 'pending')
    .delete()

  if (count > 0)
    await refreshPendingCountForScope(scope)

  return count
}

export function matchingRevision(record: OutboxMutationRecord) {
  return offlineDb.outboxMutations.where('id').equals(record.id!).filter(current => current.scope === record.scope && current.status === 'pending' && current.revision === record.revision)
}

const directWrites = new Map<string, Promise<unknown>>()

/** Serialize the direct attempt and its offline fallback, independently of the replay lock. */
export async function serializeWrite<T>(subject: string, write: () => Promise<T>): Promise<T> {
  const name = `insight-book-write:${subject}`

  if (navigator.locks?.request)
    return navigator.locks.request(name, write)

  const task = Promise.resolve(directWrites.get(name)).catch(() => {}).then(write)
  directWrites.set(name, task)

  try {
    return await task
  }
  finally {
    if (directWrites.get(name) === task)
      directWrites.delete(name)
  }
}
