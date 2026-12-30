import type { OutboxFlushResult } from './replay'
import type { OutboxMutationRecord } from '~/00.infrastructure/database/outbox-schema'
import { offlineDb } from '~/00.infrastructure/database/offline-db'
import { getCacheScope } from '~/00.infrastructure/database/offline.service'
import { isOutboxSyncing, lacksTargetLanguage, pendingOutboxCount, refreshPendingCountForScope } from '~/00.infrastructure/outbox/status'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { activityQueue } from './handlers/activity'
import { bookQueue } from './handlers/books'
import { dictionaryQueue } from './handlers/dictionary'
import { highlightQueue } from './handlers/highlights'
import { runFlush } from './replay'

export { generateIdempotencyKey } from './queue'
export type { OutboxFlushResult, OutboxSyncedDomain } from './replay'
export {
  conflictedChangesCount,
  conflictedHighlightDrafts,
  failedByType,
  failedOutboxCount,
  isOutboxSyncing,
  legacyDictionaryCount,
  pendingOutboxCount,
} from './status'

export interface OutboxHandlers {
  onSynced?: (result: OutboxFlushResult) => void
}

let outboxHandlers: OutboxHandlers = {}
let generation = 0
const running = new Map<string, { generation: number, task: Promise<OutboxFlushResult> }>()
let retryTimer: ReturnType<typeof setTimeout> | undefined

export function configureOutboxService(handlers: OutboxHandlers): void {
  outboxHandlers = { ...outboxHandlers, ...handlers }
}

function clearRetryTimer(): void {
  clearTimeout(retryTimer)
  retryTimer = undefined
}

async function scheduleNextFlush(scope: string, isCurrent: () => boolean): Promise<void> {
  if (!isCurrent() || isEffectivelyOffline())
    return

  const rows = await offlineDb.outboxMutations
    .where('[scope+status]')
    .equals([scope, 'pending'])
    .sortBy('createdAt')
  const next = rows[0]

  if (!next || !isCurrent() || isEffectivelyOffline())
    return

  retryTimer = setTimeout(() => {
    retryTimer = undefined

    if (isCurrent())
      void flush().catch(() => {})
  }, Math.max(0, next.nextRetryAt - Date.now()))
}

async function flush(): Promise<OutboxFlushResult> {
  const scope = getCacheScope()

  if (!scope || isEffectivelyOffline()) {
    const remaining = await refreshPendingCountForScope(scope)

    return { synced: 0, failed: 0, remaining, touchedDomains: [] }
  }

  const previous = running.get(scope)

  if (previous?.generation === generation)
    return previous.task

  clearRetryTimer()
  const revision = generation
  const isCurrent = () => revision === generation && getCacheScope() === scope
  const run = () => runFlush(scope, isCurrent)
  isOutboxSyncing.value = true

  // Keep the same account serial across sign-out/sign-in, even without Web Locks.
  const task = Promise.resolve(previous?.task).catch(() => {}).then(async () => {
    const result = await (navigator.locks?.request
      ? navigator.locks.request(`insight-book-outbox:${scope}`, run)
      : run())

    if (isCurrent() && result.synced > 0)
      outboxHandlers.onSynced?.(result)

    await scheduleNextFlush(scope, isCurrent)

    return result
  }).finally(() => {
    if (running.get(scope)?.task === task) {
      running.delete(scope)

      if (isCurrent())
        isOutboxSyncing.value = false
    }
  })
  running.set(scope, { generation: revision, task })

  return task
}

function prepareRetry(row: OutboxMutationRecord, legacyTarget?: string) {
  // An old, edited POST is ambiguous. Only an explicit dismissal may remove the draft.
  if (row.type === 'highlights.create' && row.payload.legacyConflict)
    return false

  if (lacksTargetLanguage(row)) {
    if (!legacyTarget)
      return false

    row.payload.targetLang = legacyTarget
  }

  return true
}

export const outboxService = {
  pendingCount: pendingOutboxCount,
  isSyncing: isOutboxSyncing,

  async refreshPendingCount(): Promise<number> {
    return refreshPendingCountForScope(getCacheScope())
  },

  resetRuntimeState(): void {
    clearRetryTimer()
    generation++
    void refreshPendingCountForScope(null)
    isOutboxSyncing.value = false
  },

  async retryFailed(legacyTarget?: string, dismissConflicts = false) {
    const scope = getCacheScope()

    if (!scope || isEffectivelyOffline())
      return

    await offlineDb.transaction('rw', offlineDb.outboxMutations, async () => {
      const rows = await offlineDb.outboxMutations.where('[scope+status]')
        .equals([scope, 'failed'])
        .toArray()

      for (const row of rows) {
        if (row.conflictedChange && dismissConflicts) {
          await offlineDb.outboxMutations.delete(row.id!)
          continue
        }

        if (!prepareRetry(row, legacyTarget))
          continue

        const newer = row.type === 'book.progress' && await offlineDb.outboxMutations.where('[scope+dedupeKey]')
          .equals([scope, row.dedupeKey])
          .filter(item => item.id! > row.id!)
          .count()

        if (newer)
          await offlineDb.outboxMutations.delete(row.id!)
        else
          await offlineDb.outboxMutations.update(row.id!, { payload: row.payload, status: 'pending', attempts: 0, nextRetryAt: 0 })
      }
    })
    await refreshPendingCountForScope(scope)

    if (getCacheScope() === scope)
      await flush()
  },

  ...bookQueue,
  ...dictionaryQueue,
  ...highlightQueue,
  ...activityQueue,
  flush,
}
