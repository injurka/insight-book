import type { HighlightCreatePayload, HighlightDeletePayload, HighlightUpdatePayload, OutboxMutationRecord } from '~/00.infrastructure/database/outbox-schema'
import type { Highlight } from '~/01.shared/types/models'
import { cacheCreatedHighlight, commitHighlight } from '~/00.infrastructure/database/highlight-cache'
import { cloneForStorage, offlineDb } from '~/00.infrastructure/database/offline-db'
import { getCacheScope } from '~/00.infrastructure/database/offline.service'
import { api } from '~/00.infrastructure/http/api.service'
import { deletePendingByDedupeKey, generateIdempotencyKey, matchingRevision, resolveIdempotencyKey, serializeWrite, upsertCoalescedMutation } from '~/00.infrastructure/outbox/queue'
import { replayDeletion } from '~/00.infrastructure/outbox/retry'
import { refreshPendingCountForScope } from '~/00.infrastructure/outbox/status'
import { applyAcl } from '~/01.shared/lib/acl'
import { HighlightSchema } from '~/01.shared/types/schemas/highlight.schema'

function hasLegacyEdits(row: OutboxMutationRecord<'highlights.create'>) {
  const { version, pendingEdits } = row.payload

  return version === 1 || (!version && !pendingEdits && !!row.revision)
}

function ambiguousDraft(current: OutboxMutationRecord<'highlights.create'>, created: Highlight) {
  if (!hasLegacyEdits(current))
    return false

  const local = highlightEdits({ ...current.payload.data, ...current.payload.pendingEdits })

  return Object.entries(local).some(([field, value]) => JSON.stringify(created[field as keyof Highlight]) !== JSON.stringify(value))
}

async function completeHighlightCreation(record: OutboxMutationRecord, payload: HighlightCreatePayload, created: Highlight) {
  const { outboxMutations, bookHighlights, cacheRevisions } = offlineDb

  return offlineDb.transaction('rw', [outboxMutations, bookHighlights, cacheRevisions], async () => {
    const current = await offlineDb.outboxMutations.get(record.id!)

    // Another tab may already have completed this creation.
    if (current?.type !== 'highlights.create' || current.scope !== record.scope)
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

    if (ambiguousDraft(current, created)) {
      await cacheCreatedHighlight(record.scope, created, payload.tempId)
      await outboxMutations.update(record.id!, {
        payload: { ...current.payload, legacyConflict: true },
        status: 'failed',
        conflictedChange: true,
        lastError: 'Review the unsynced highlight draft',
      })

      return 'conflict' as const
    }

    const edits = current.payload.pendingEdits
    await cacheCreatedHighlight(record.scope, { ...created, ...edits }, payload.tempId)

    if (!edits || Object.keys(edits).length === 0) {
      await offlineDb.outboxMutations.delete(record.id!)

      return
    }

    await offlineDb.outboxMutations.update(record.id!, {
      type: 'highlights.update',
      dedupeKey: `highlights.update:${created.id}`,
      payload: {
        id: created.id,
        data: edits,
      },
      status: 'pending',
      attempts: 0,
      nextRetryAt: 0,
      revision: (current.revision ?? 0) + 1,
    })
  })
}

async function commitReplay(record: OutboxMutationRecord<'highlights.update' | 'highlights.delete'>) {
  const { outboxMutations, bookHighlights, cacheRevisions } = offlineDb
  await offlineDb.transaction('rw', [outboxMutations, bookHighlights, cacheRevisions], async () => {
    if (await matchingRevision(record).count())
      await commitHighlight(record.scope, record.payload.id, record.type === 'highlights.update' ? record.payload.data : null)
  }).catch(() => {})
}

export async function replayHighlight(record: OutboxMutationRecord<'highlights.create' | 'highlights.update' | 'highlights.delete'>) {
  switch (record.type) {
    case 'highlights.create': {
      const payload = record.payload
      const raw = await api.highlights.create(payload.data, { idempotencyKey: resolveIdempotencyKey(record) })
      const created = applyAcl(HighlightSchema, raw, 'outbox.highlights.create()')

      return completeHighlightCreation(record, payload, created)
    }
    case 'highlights.update': {
      const payload = record.payload
      await api.highlights.update(payload.id, payload.data)
      await commitReplay(record)

      return
    }
    case 'highlights.delete': {
      const payload = record.payload
      await replayDeletion(record, () => api.highlights.delete(payload.id))
      await commitReplay(record)
    }
  }
}

function highlightEdits(data: Partial<Highlight>) {
  const edits: HighlightCreatePayload['pendingEdits'] = {}

  if (data.color !== undefined)
    edits.color = data.color

  if (data.note !== undefined)
    edits.note = data.note

  if (data.translation !== undefined)
    edits.translation = data.translation

  if (data.analysisData !== undefined)
    edits.analysisData = data.analysisData

  if (data.text !== undefined)
    edits.text = data.text

  if (data.pageNum !== undefined)
    edits.pageNum = data.pageNum

  if (data.chapter !== undefined)
    edits.chapter = data.chapter

  return edits
}

function applyQueuedHighlight(items: Map<number, Highlight>, row: OutboxMutationRecord, bookId?: number) {
  switch (row.type) {
    case 'highlights.delete':
      items.delete(row.payload.id)
      break
    case 'highlights.update': {
      const { id, data } = row.payload
      const current = items.get(id)

      if (current)
        items.set(id, { ...current, ...highlightEdits(data) })

      break
    }
    case 'highlights.create': {
      const { data, tempId, pendingEdits, legacyConflict } = row.payload

      if (row.createCancelled || legacyConflict || (bookId && data.bookId !== bookId))
        return

      items.set(tempId, HighlightSchema.parse({
        ...data,
        ...pendingEdits,
        id: tempId,
        userId: Number(row.scope.slice(1)),
        createdAt: new Date(row.createdAt).toISOString(),
      }))
    }
  }
}

/** A missing server row can still have an unsent local patch that needs the cached text. */
async function restoreEditedHighlights(
  scope: string,
  rows: OutboxMutationRecord[],
  items: Map<number, Highlight>,
  bookId?: number,
) {
  const missing = new Set(rows.flatMap(row => row.type === 'highlights.update' && !items.has(row.payload.id) ? [row.payload.id] : []))

  if (!missing.size)
    return

  const books = bookId
    ? await offlineDb.bookHighlights.where('[scope+bookId]').equals([scope, bookId]).toArray()
    : await offlineDb.bookHighlights.where('scope').equals(scope).toArray()

  for (const book of books) {
    for (const item of book.highlights) {
      if (missing.has(item.id))
        items.set(item.id, item)
    }
  }
}

export const highlightQueue = {
  serializeHighlightWrite<T>(id: number, write: () => Promise<T>) {
    return serializeWrite(`highlight:${getCacheScope()}:${id}`, write)
  },

  async hasQueuedHighlight(id: number) {
    const scope = getCacheScope()

    return !!scope && !!await offlineDb.outboxMutations.where('[scope+dedupeKey]')
      .anyOf([[scope, `highlights.update:${id}`], [scope, `highlights.delete:${id}`]])
      .first()
  },

  async projectHighlights(scope: string, highlights: Highlight[], bookId?: number) {
    const rows = await offlineDb.outboxMutations.where('scope').equals(scope).toArray()
    const items = new Map(highlights.filter(item => item.id > 0).map(item => [item.id, item]))
    await restoreEditedHighlights(
      scope,
      rows,
      items,
      bookId,
    )

    for (const row of rows)
      applyQueuedHighlight(items, row, bookId)

    return [...items.values()]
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

    const payload: HighlightCreatePayload = { tempId, data, version: 2 }
    await upsertCoalescedMutation(
      scope,
      `highlights.create:${tempId}`,
      { type: 'highlights.create', payload },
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

        if (existingCreate?.id === undefined || existingCreate.type !== 'highlights.create' || existingCreate.payload.legacyConflict)
          throw new Error('Highlight draft is no longer editable')

        const prev = existingCreate.payload
        const edits = highlightEdits(data)
        const payload: HighlightCreatePayload = existingCreate.createStarted || existingCreate.attempts > 0
          ? { ...prev, version: hasLegacyEdits(existingCreate) ? 1 : 2, pendingEdits: { ...prev.pendingEdits, ...edits } }
          : { ...prev, version: 2, data: { ...prev.data, ...edits } }
        await offlineDb.outboxMutations.update(existingCreate.id, {
          payload: cloneForStorage(payload),
          updatedAt: Date.now(),
          revision: (existingCreate.revision ?? 0) + 1,
        })
      })

      return
    }

    await offlineDb.transaction('rw', offlineDb.outboxMutations, async () => {
      const dedupeKey = `highlights.update:${id}`
      const existing = await offlineDb.outboxMutations
        .where('[scope+dedupeKey]')
        .equals([scope, dedupeKey])
        .filter(item => item.status === 'pending')
        .first()
      const prevData = existing?.type === 'highlights.update' ? existing.payload.data : {}
      const payload: HighlightUpdatePayload = { id, data: { ...prevData, ...data } }

      await upsertCoalescedMutation(scope, dedupeKey, { type: 'highlights.update', payload })
    })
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

        if (row.type === 'highlights.create' && row.payload.legacyConflict)
          throw new Error('Highlight draft is no longer editable')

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

    await offlineDb.transaction('rw', offlineDb.outboxMutations, async () => {
      await deletePendingByDedupeKey(scope, `highlights.update:${id}`)
      const payload: HighlightDeletePayload = { id }
      await upsertCoalescedMutation(scope, `highlights.delete:${id}`, { type: 'highlights.delete', payload })
    })
  },
}
