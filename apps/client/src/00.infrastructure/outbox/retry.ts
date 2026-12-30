import type { OutboxMutationRecord } from '~/00.infrastructure/database/outbox-schema'
import { matchingRevision } from '~/00.infrastructure/outbox/queue'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'

const MAX_OUTBOX_ATTEMPTS = 5
const BASE_RETRY_DELAY_MS = 2000
const MAX_RETRY_DELAY_MS = 5 * 60 * 1000

function getHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object')
    return null

  const errObj = error as { status?: unknown, statusCode?: unknown, response?: { status?: unknown } }
  const candidate = errObj.status ?? errObj.statusCode ?? errObj.response?.status

  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null
}

export function isIgnorableMissingResourceError(record: OutboxMutationRecord, error: unknown): boolean {
  const status = getHttpStatus(error)

  if (status === 409 && record.type === 'highlights.create' && record.createCancelled)
    return error instanceof Error && 'code' in error && error.code === 'HIGHLIGHT_DELETED'

  return status === 404 && (record.type === 'highlights.delete' || record.type === 'dictionary.remove')
}

/** A previous attempt may already have succeeded. Apply the same cache change in both cases. */
export async function replayDeletion(record: OutboxMutationRecord<'highlights.delete' | 'dictionary.remove'>, send: () => Promise<unknown>) {
  try {
    await send()
  }
  catch (error) {
    if (!isIgnorableMissingResourceError(record, error))
      throw error
  }
}

function retryAfterMs(error: unknown): number {
  const value = (error as { retryAfter?: string } | null)?.retryAfter

  if (!value)
    return 0

  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()

  return Number.isFinite(ms) ? Math.min(ms, 2_147_483_647) : 0
}

export async function handleExecutionError(record: OutboxMutationRecord, error: unknown): Promise<'stop' | 'continue'> {
  if (record.id === undefined)
    return 'continue'

  if (isIgnorableMissingResourceError(record, error)) {
    await matchingRevision(record).delete()

    return 'continue'
  }

  const nextAttempts = record.attempts + 1
  const errorMessage = error instanceof Error ? error.message : String(error)

  const status = getHttpStatus(error)
  const transient = canUseOfflineFallback(error) || status === 429 || status === 408

  if (transient && nextAttempts < MAX_OUTBOX_ATTEMPTS) {
    const delay = Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** (nextAttempts - 1))
    const changed = await matchingRevision(record).modify({
      attempts: nextAttempts,
      nextRetryAt: Date.now() + Math.max(delay, retryAfterMs(error)),
      lastError: errorMessage,
      updatedAt: Date.now(),
    })

    return changed ? 'stop' : 'continue'
  }

  await matchingRevision(record).modify({
    status: 'failed',
    conflictedChange: status === 404 || status === 409,
    attempts: nextAttempts,
    lastError: errorMessage,
    updatedAt: Date.now(),
  })

  return 'continue'
}
