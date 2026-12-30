import type { OutboxMutationRecord } from '~/00.infrastructure/database/outbox-schema'
import { dictionaryChangeKey } from '~/00.infrastructure/database/dictionary-changes'
import { offlineDb } from '~/00.infrastructure/database/offline-db'
import { getCacheScope } from '~/00.infrastructure/database/offline.service'
import { matchingRevision } from '~/00.infrastructure/outbox/queue'
import { lacksTargetLanguage, refreshPendingCountForScope } from '~/00.infrastructure/outbox/status'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { replayHeartbeat } from './handlers/activity'
import { replayBookProgress } from './handlers/books'
import { replayDictionary } from './handlers/dictionary'
import { replayHighlight } from './handlers/highlights'
import { handleExecutionError, isIgnorableMissingResourceError } from './retry'

export type OutboxSyncedDomain = 'activity' | 'books' | 'dictionary' | 'highlights'

export interface OutboxFlushResult {
  synced: number
  failed: number
  remaining: number
  touchedDomains: OutboxSyncedDomain[]
}

function mutationSubject(record: OutboxMutationRecord): string {
  if (record.type === 'dictionary.submitReview')
    return `review:${record.payload.wordId}`

  if (record.type === 'dictionary.upsert' || record.type === 'dictionary.remove')
    return `word:${dictionaryChangeKey(record)}`

  return record.dedupeKey.replace(/^highlights\.(?:update|delete):/, 'highlight:')
}

async function executeOutboxRecord(record: OutboxMutationRecord): Promise<OutboxSyncedDomain | null> {
  switch (record.type) {
    case 'activity.heartbeat':
      await replayHeartbeat(record)

      return 'activity'
    case 'book.progress':
      await replayBookProgress(record)

      return 'books'
    case 'dictionary.submitReview':
    case 'dictionary.remove':
    case 'dictionary.upsert':
      await replayDictionary(record)

      return 'dictionary'
    case 'highlights.create':
    case 'highlights.delete':
    case 'highlights.update':
      return await replayHighlight(record) === 'conflict' ? null : 'highlights'
  }
}

async function processOutboxRecord(record: OutboxMutationRecord, touched: Set<OutboxSyncedDomain>): Promise<'synced' | 'dropped' | 'failed' | 'stop'> {
  try {
    if (lacksTargetLanguage(record))
      throw new Error('Review the target language before replaying this legacy change')

    const domain = await executeOutboxRecord(record)

    if (!domain)
      return 'failed'

    if (record.id !== undefined && record.type !== 'highlights.create' && record.type !== 'book.progress')
      await matchingRevision(record).delete()

    touched.add(domain)

    return 'synced'
  }
  catch (err) {
    const action = await handleExecutionError(record, err)

    if (action === 'stop')
      return 'stop'

    return isIgnorableMissingResourceError(record, err) ? 'dropped' : 'failed'
  }
}

async function canProcessRecord(record: OutboxMutationRecord, now: number): Promise<boolean> {
  if (
    isEffectivelyOffline()
    || getCacheScope() !== record.scope
    || record.nextRetryAt > now
    || record.id === undefined
  ) {
    return false
  }

  const revision = matchingRevision(record)
  const isCurrent = record.type === 'highlights.create' && !record.createStarted
    ? await revision.modify({ createStarted: true })
    : await revision.count()

  return isCurrent > 0 && getCacheScope() === record.scope && !isEffectivelyOffline()
}

export async function runFlush(scope: string, isCurrent: () => boolean): Promise<OutboxFlushResult> {
  const touched = new Set<OutboxSyncedDomain>()
  let synced = 0
  let failed = 0

  const now = Date.now()
  const rows = await offlineDb.outboxMutations
    .where('[scope+status]')
    .equals([scope, 'pending'])
    .sortBy('createdAt')

  const failures = await offlineDb.outboxMutations.where('[scope+status]').equals([scope, 'failed']).toArray()
  const blocked = new Set(failures.map(mutationSubject))

  for (const record of rows) {
    if (!isCurrent())
      break

    if (blocked.has(mutationSubject(record))) {
      await matchingRevision(record).modify({ status: 'failed', lastError: 'Waiting for an earlier change' })
      failed++
      continue
    }

    if (!await canProcessRecord(record, now) || !isCurrent())
      break

    const outcome = await processOutboxRecord(record, touched)

    if (outcome === 'stop')
      break

    if (outcome === 'synced') {
      synced++
    }
    else if (outcome === 'failed') {
      blocked.add(mutationSubject(record))
      failed++
    }
  }

  const remaining = isCurrent() ? await refreshPendingCountForScope(scope) : 0

  return { synced, failed, remaining, touchedDomains: [...touched] }
}
