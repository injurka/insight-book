import type {
  BookProgressPayload,
  DictionaryRemovePayload,
  DictionaryReviewPayload,
  DictionaryUpsertPayload,
  HeartbeatPayload,
  HighlightCreatePayload,
  HighlightDeletePayload,
  HighlightUpdatePayload,
  OutboxMutationPayload,
  OutboxMutationRecord,
  OutboxMutationType,
} from './offline-db'
import type { Book, Highlight, UserDictItem } from '~/01.shared/types/models'
import { ref } from 'vue'
import { applyAcl } from '~/01.shared/lib/acl'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { HighlightSchema } from '~/01.shared/types/schemas/highlight.schema'
import { api } from './api.service'
import { cacheBookPosition, pendingRemovals } from './offline-book'
import { cloneForStorage, offlineDb } from './offline-db'
import { getAppLanguage, getCacheScope, offlineService } from './offline.service'

const MAX_OUTBOX_ATTEMPTS = 5
const BASE_RETRY_DELAY_MS = 2000
const MAX_RETRY_DELAY_MS = 5 * 60 * 1000

export type OutboxSyncedDomain = 'activity' | 'books' | 'dictionary' | 'highlights'

export interface OutboxFlushResult {
  synced: number
  failed: number
  remaining: number
  touchedDomains: OutboxSyncedDomain[]
}

export interface OutboxHandlers {
  onSynced?: (result: OutboxFlushResult) => void
}

let outboxHandlers: OutboxHandlers = {}
let activeFlushPromise: Promise<OutboxFlushResult> | null = null
let retryTimer: ReturnType<typeof setTimeout> | undefined

export const failedByType = ref(new Map<OutboxMutationType, number>())
export const failedOutboxCount = ref(0)
export const legacyDictionaryCount = ref(0)
export const conflictedChangesCount = ref(0)
export const pendingOutboxCount = ref(0)
export const isOutboxSyncing = ref(false)

export function configureOutboxService(handlers: OutboxHandlers): void {
  outboxHandlers = { ...outboxHandlers, ...handlers }
}

function getHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object')
    return null

  const errObj = error as { status?: unknown, statusCode?: unknown, response?: { status?: unknown } }
  const candidate = errObj.status ?? errObj.statusCode ?? errObj.response?.status

  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null
}

function domainForMutation(type: OutboxMutationType): OutboxSyncedDomain {
  if (type === 'activity.heartbeat')
    return 'activity'

  if (type === 'book.progress')
    return 'books'

  if (type.startsWith('highlights.'))
    return 'highlights'

  return 'dictionary'
}

function lacksTargetLanguage(record: OutboxMutationRecord) {
  return (record.type === 'dictionary.upsert' || record.type === 'dictionary.remove')
    && !(record.payload as DictionaryUpsertPayload | DictionaryRemovePayload).targetLang
}

function mutationSubject(record: OutboxMutationRecord): string {
  if (record.type === 'dictionary.submitReview')
    return `review:${(record.payload as DictionaryReviewPayload).wordId}`

  return record.dedupeKey.replace(/^dictionary\.(?:upsert|remove):/, 'word:').replace(/^highlights\.(?:update|delete):/, 'highlight:')
}

async function refreshPendingCountForScope(scope: string | null): Promise<number> {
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

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    return crypto.randomUUID()

  return `ob-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
}

function resolveIdempotencyKey(record: OutboxMutationRecord): string {
  if (record.idempotencyKey)
    return record.idempotencyKey

  return `ob-rec-${record.id ?? 'x'}-${record.createdAt}`
}

async function upsertCoalescedMutation(
  scope: string,
  type: OutboxMutationType,
  dedupeKey: string,
  payload: OutboxMutationPayload,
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
      payload: cloneForStorage(payload),
      idempotencyKey: type === 'highlights.create' ? resolveIdempotencyKey(existing) : idempotencyKey,
      updatedAt: now,
      nextRetryAt: 0,
      attempts: 0,
      revision: (existing.revision ?? 0) + 1,
    })
  }
  else {
    await offlineDb.outboxMutations.add({
      scope,
      type,
      dedupeKey,
      idempotencyKey,
      createStarted,
      payload: cloneForStorage(payload),
      status: 'pending',
      attempts: 0,
      nextRetryAt: 0,
      createdAt: now,
      updatedAt: now,
    })
  }

  await refreshPendingCountForScope(scope)
}

async function deletePendingByDedupeKey(scope: string, dedupeKey: string): Promise<number> {
  const count = await offlineDb.outboxMutations
    .where('[scope+dedupeKey]')
    .equals([scope, dedupeKey])
    .filter(item => item.status === 'pending')
    .delete()

  if (count > 0)
    await refreshPendingCountForScope(scope)

  return count
}

async function reconcileCreatedHighlightInCache(
  bookId: number,
  tempId: number,
  created: Highlight,
  edits?: HighlightCreatePayload['data'],
): Promise<void> {
  const cached = await offlineService.getHighlights(bookId)

  if (!cached)
    return

  const highlight = edits
    ? {
        ...created,
        color: edits.color,
        note: edits.note === undefined ? created.note : edits.note,
        translation: edits.translation === undefined ? created.translation : edits.translation,
      }
    : created
  const updated = cached.map(item => item.id === tempId ? highlight : item)

  if (!updated.some(item => item.id === created.id))
    updated.push(highlight)

  await offlineService.saveHighlights(bookId, updated).catch(() => {})
}

function matchingRevision(record: OutboxMutationRecord) {
  return offlineDb.outboxMutations.where('id').equals(record.id!).filter(current => current.status === 'pending' && current.revision === record.revision)
}

function matchesHighlightEdits(created: Highlight, edits: HighlightCreatePayload['data']): boolean {
  return edits.color === created.color
    && (edits.note === undefined || edits.note === created.note)
    && (edits.translation === undefined || edits.translation === created.translation)
}

async function completeHighlightCreation(record: OutboxMutationRecord, payload: HighlightCreatePayload, created: Highlight): Promise<void> {
  const followup = await offlineDb.transaction('rw', offlineDb.outboxMutations, async () => {
    const current = await offlineDb.outboxMutations.get(record.id!)

    // Another tab may already have completed this creation.
    if (current?.type !== 'highlights.create')
      return

    if (current.createCancelled) {
      await offlineDb.outboxMutations.update(record.id!, {
        type: 'highlights.delete',
        dedupeKey: `highlights.delete:${created.id}`,
        payload: { id: created.id },
        status: 'pending',
        attempts: 0,
        nextRetryAt: 0,
        revision: (current.revision ?? 0) + 1,
      })

      return
    }

    const { data: edits } = current.payload as HighlightCreatePayload

    // A retry can return the original response even if the queued draft was edited.
    if (matchesHighlightEdits(created, edits)) {
      await offlineDb.outboxMutations.delete(record.id!)

      return { edits: undefined }
    }

    await offlineDb.outboxMutations.update(record.id!, {
      type: 'highlights.update',
      dedupeKey: `highlights.update:${created.id}`,
      payload: {
        id: created.id,
        data: { color: edits.color, note: edits.note, translation: edits.translation },
      },
      status: 'pending',
      attempts: 0,
      nextRetryAt: 0,
      revision: (current.revision ?? 0) + 1,
    })

    return { edits }
  })

  if (followup && getCacheScope() === record.scope) {
    await reconcileCreatedHighlightInCache(
      payload.data.bookId,
      payload.tempId,
      created,
      followup.edits,
    ).catch(() => {})
  }
}

async function replayBookProgress(record: OutboxMutationRecord): Promise<void> {
  const payload = record.payload as BookProgressPayload

  if (pendingRemovals(record.scope).includes(payload.bookId)) {
    await matchingRevision(record).delete()

    return
  }

  await api.books.updateInfo(payload.bookId, payload.data)
  // A newer page, or a deletion, may have won while the HTTP call was in flight.
  await offlineDb.transaction('rw', [offlineDb.outboxMutations, offlineDb.booksList, offlineDb.books], async () => {
    if (await matchingRevision(record).count()) {
      await cacheBookPosition(
        record.scope,
        payload.bookId,
        payload.data,
        true,
      )
      await matchingRevision(record).delete()
    }
  })
}

async function executeOutboxRecord(record: OutboxMutationRecord): Promise<void> {
  switch (record.type) {
    case 'activity.heartbeat': {
      await api.activity.sendHeartbeat(record.payload as HeartbeatPayload, { idempotencyKey: resolveIdempotencyKey(record) })

      return
    }
    case 'book.progress':
      return replayBookProgress(record)
    case 'dictionary.submitReview': {
      const payload = record.payload as DictionaryReviewPayload
      await api.dictionary.submitReview(payload.wordId, payload.grade, { idempotencyKey: resolveIdempotencyKey(record), reviewedAt: payload.reviewedAt ?? new Date(record.createdAt).toISOString() })
      await offlineService.invalidateDictionaryCache().catch(() => {})

      return
    }
    case 'dictionary.upsert': {
      const payload = record.payload as DictionaryUpsertPayload
      await api.dictionary.upsert(payload.item, { idempotencyKey: resolveIdempotencyKey(record), targetLang: payload.targetLang })
      await offlineService.invalidateDictionaryCache().catch(() => {})

      return
    }
    case 'dictionary.remove': {
      const payload = record.payload as DictionaryRemovePayload
      await api.dictionary.remove(payload.word, payload.language, payload.targetLang)
      await offlineService.invalidateDictionaryCache().catch(() => {})

      return
    }
    case 'highlights.create': {
      const payload = record.payload as HighlightCreatePayload
      const raw = await api.highlights.create(payload.data, { idempotencyKey: resolveIdempotencyKey(record) })
      const created = applyAcl(HighlightSchema, raw, 'outbox.highlights.create()')
      await completeHighlightCreation(record, payload, created)

      return
    }
    case 'highlights.update': {
      const payload = record.payload as HighlightUpdatePayload
      await api.highlights.update(payload.id, payload.data)

      return
    }
    case 'highlights.delete': {
      const payload = record.payload as HighlightDeletePayload
      await api.highlights.delete(payload.id)
    }
  }
}

function isIgnorableMissingResourceError(record: OutboxMutationRecord, error: unknown): boolean {
  const status = getHttpStatus(error)

  return status === 404 && (record.type === 'highlights.delete' || record.type === 'dictionary.remove')
}

function retryAfterMs(error: unknown): number {
  const value = (error as { retryAfter?: string } | null)?.retryAfter

  if (!value)
    return 0

  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()

  return Number.isFinite(ms) ? Math.min(ms, 2_147_483_647) : 0
}

async function handleExecutionError(record: OutboxMutationRecord, error: unknown): Promise<'stop' | 'continue'> {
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

async function processOutboxRecord(record: OutboxMutationRecord, touched: Set<OutboxSyncedDomain>): Promise<'synced' | 'dropped' | 'failed' | 'stop'> {
  try {
    if (lacksTargetLanguage(record))
      throw new Error('Review the target language before replaying this legacy change')

    await executeOutboxRecord(record)

    if (record.id !== undefined && record.type !== 'highlights.create' && record.type !== 'book.progress')
      await matchingRevision(record).delete()

    touched.add(domainForMutation(record.type))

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

async function runFlush(scope: string): Promise<OutboxFlushResult> {
  isOutboxSyncing.value = true
  const touched = new Set<OutboxSyncedDomain>()
  let synced = 0
  let failed = 0

  try {
    const now = Date.now()
    const rows = await offlineDb.outboxMutations
      .where('[scope+status]')
      .equals([scope, 'pending'])
      .sortBy('createdAt')

    const failures = await offlineDb.outboxMutations.where('[scope+status]').equals([scope, 'failed']).toArray()
    const blocked = new Set(failures.map(mutationSubject))

    for (const record of rows) {
      if (blocked.has(mutationSubject(record))) {
        await matchingRevision(record).modify({ status: 'failed', lastError: 'Waiting for an earlier change' })
        failed++
        continue
      }

      if (!await canProcessRecord(record, now))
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
  }
  finally {
    isOutboxSyncing.value = false
  }

  const remaining = await refreshPendingCountForScope(getCacheScope())
  const result: OutboxFlushResult = {
    synced,
    failed,
    remaining,
    touchedDomains: [...touched],
  }

  if (synced > 0)
    outboxHandlers.onSynced?.(result)

  return result
}

function clearRetryTimer(): void {
  clearTimeout(retryTimer)
  retryTimer = undefined
}

async function scheduleNextFlush(scope: string, flush: () => Promise<OutboxFlushResult>): Promise<void> {
  if (getCacheScope() !== scope || isEffectivelyOffline())
    return

  const rows = await offlineDb.outboxMutations
    .where('[scope+status]')
    .equals([scope, 'pending'])
    .sortBy('createdAt')
  const next = rows[0]

  if (!next || getCacheScope() !== scope || isEffectivelyOffline())
    return

  retryTimer = setTimeout(() => {
    retryTimer = undefined

    if (getCacheScope() === scope)
      void flush().catch(() => {})
  }, Math.max(0, next.nextRetryAt - Date.now()))
}

async function flush(): Promise<OutboxFlushResult> {
  const scope = getCacheScope()

  if (!scope || isEffectivelyOffline()) {
    const remaining = await refreshPendingCountForScope(scope)

    return { synced: 0, failed: 0, remaining, touchedDomains: [] }
  }

  if (activeFlushPromise)
    return activeFlushPromise

  clearRetryTimer()
  const run = () => runFlush(scope)
  const task = navigator.locks?.request
    ? navigator.locks.request(`insight-book-outbox:${scope}`, run)
    : run()
  activeFlushPromise = task.then(async (result) => {
    await scheduleNextFlush(scope, flush)

    return result
  }).finally(() => {
    activeFlushPromise = null
  })

  return activeFlushPromise
}

export const outboxService = {
  pendingCount: pendingOutboxCount,
  isSyncing: isOutboxSyncing,

  async refreshPendingCount(): Promise<number> {
    return refreshPendingCountForScope(getCacheScope())
  },

  resetRuntimeState(): void {
    clearRetryTimer()
    failedByType.value.clear()
    failedOutboxCount.value = 0
    legacyDictionaryCount.value = 0
    conflictedChangesCount.value = 0
    pendingOutboxCount.value = 0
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

        if (lacksTargetLanguage(row)) {
          if (!legacyTarget)
            continue

          const payload = row.payload as DictionaryUpsertPayload | DictionaryRemovePayload
          payload.targetLang = legacyTarget
        }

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

  async pendingBookPages() {
    const scope = getCacheScope()
    const pages = new Map<number, number>()

    if (scope) {
      const rows = await offlineDb.outboxMutations.where('scope').equals(scope).sortBy('id')

      for (const row of rows) {
        if (row.type !== 'book.progress')
          continue

        const { bookId, data } = row.payload as BookProgressPayload

        if (typeof data.currentPage === 'number')
          pages.set(bookId, data.currentPage)
      }
    }

    return pages
  },

  async enqueueBookProgress(bookId: number, data: Partial<Book>): Promise<void> {
    const scope = getCacheScope()

    if (!scope)
      return

    await offlineDb.transaction(
      'rw',
      offlineDb.outboxMutations,
      offlineDb.books,
      async () => {
        const dedupeKey = `book.progress:${bookId}`

        await offlineDb.outboxMutations.where('[scope+dedupeKey]').equals([scope, dedupeKey]).filter(item => item.status === 'failed').delete()
        await cacheBookPosition(
          scope,
          bookId,
          cloneForStorage(data),
          false,
        )
        const existing = await offlineDb.outboxMutations
          .where('[scope+dedupeKey]')
          .equals([scope, dedupeKey])
          .filter(item => item.status === 'pending')
          .first()

        const prevData = existing ? (existing.payload as BookProgressPayload).data : {}
        const merged: BookProgressPayload = {
          bookId,
          data: { ...prevData, ...data },
        }

        await upsertCoalescedMutation(
          scope,
          'book.progress',
          dedupeKey,
          merged,
        )
      },
    )
  },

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
        'dictionary.upsert',
        `dictionary.upsert:${targetLang}:${lang}:${wordKey}`,
        payload,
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
      await upsertCoalescedMutation(
        scope,
        'dictionary.remove',
        `dictionary.remove:${targetLang}:${lang}:${wordKey}`,
        payload,
      )
    })
  },

  async enqueueHighlightCreate(
    tempId: number,
    data: HighlightCreatePayload['data'],
    idempotencyKey = generateIdempotencyKey(),
    createStarted = false,
  ): Promise<void> {
    const scope = getCacheScope()

    if (!scope)
      throw new Error('No active account for pending changes')

    const payload: HighlightCreatePayload = { tempId, data }
    await upsertCoalescedMutation(
      scope,
      'highlights.create',
      `highlights.create:${tempId}`,
      payload,
      idempotencyKey,
      createStarted,
    )
  },

  async enqueueHighlightUpdate(id: number, data: Partial<Highlight>): Promise<void> {
    const scope = getCacheScope()

    if (!scope)
      throw new Error('No active account for pending changes')

    if (id < 0) {
      await offlineDb.transaction('rw', offlineDb.outboxMutations, async () => {
        const existingCreate = await offlineDb.outboxMutations
          .where('[scope+dedupeKey]')
          .equals([scope, `highlights.create:${id}`])
          .filter(item => !item.createCancelled)
          .first()

        if (existingCreate?.id === undefined)
          return

        const prev = existingCreate.payload as HighlightCreatePayload
        await offlineDb.outboxMutations.update(existingCreate.id, {
          payload: cloneForStorage({
            ...prev,
            data: {
              ...prev.data,
              color: data.color ?? prev.data.color,
              note: data.note !== undefined ? data.note : prev.data.note,
              translation: data.translation !== undefined ? data.translation : prev.data.translation,
            },
          }),
          updatedAt: Date.now(),
          revision: (existingCreate.revision ?? 0) + 1,
        })
      })

      return
    }

    const dedupeKey = `highlights.update:${id}`
    const existing = await offlineDb.outboxMutations
      .where('[scope+dedupeKey]')
      .equals([scope, dedupeKey])
      .filter(item => item.status === 'pending')
      .first()
    const prevData = existing ? (existing.payload as HighlightUpdatePayload).data : {}
    const payload: HighlightUpdatePayload = { id, data: { ...prevData, ...data } }

    await upsertCoalescedMutation(
      scope,
      'highlights.update',
      dedupeKey,
      payload,
    )
  },

  async enqueueHighlightDelete(id: number): Promise<void> {
    const scope = getCacheScope()

    if (!scope)
      throw new Error('No active account for pending changes')

    if (id < 0) {
      await offlineDb.transaction('rw', offlineDb.outboxMutations, async () => {
        const row = await offlineDb.outboxMutations
          .where('[scope+dedupeKey]')
          .equals([scope, `highlights.create:${id}`])
          .first()

        if (row?.id === undefined)
          return

        if (row.createStarted || row.attempts > 0) {
          await offlineDb.outboxMutations.update(row.id, {
            createCancelled: true,
            status: 'pending',
            attempts: 0,
            nextRetryAt: 0,
            revision: (row.revision ?? 0) + 1,
          })
        }
        else {
          await offlineDb.outboxMutations.delete(row.id)
        }
      })
      await refreshPendingCountForScope(scope)

      return
    }

    await deletePendingByDedupeKey(scope, `highlights.update:${id}`)
    const payload: HighlightDeletePayload = { id }
    await upsertCoalescedMutation(
      scope,
      'highlights.delete',
      `highlights.delete:${id}`,
      payload,
    )
  },

  flush,
}
