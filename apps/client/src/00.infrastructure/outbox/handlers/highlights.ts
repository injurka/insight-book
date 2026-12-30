import type { HighlightCreatePayload, HighlightDeletePayload, HighlightUpdatePayload, OutboxMutationRecord } from '~/00.infrastructure/database/outbox-schema'
import type { Highlight } from '~/01.shared/types/models'
import { cloneForStorage, offlineDb } from '~/00.infrastructure/database/offline-db'
import { getCacheScope, offlineService } from '~/00.infrastructure/database/offline.service'
import { api } from '~/00.infrastructure/http/api.service'
import { deletePendingByDedupeKey, generateIdempotencyKey, resolveIdempotencyKey, upsertCoalescedMutation } from '~/00.infrastructure/outbox/queue'
import { refreshPendingCountForScope } from '~/00.infrastructure/outbox/status'
import { applyAcl } from '~/01.shared/lib/acl'
import { HighlightSchema } from '~/01.shared/types/schemas/highlight.schema'

async function reconcileCreatedHighlightInCache(
  scope: string,
  bookId: number,
  tempId: number,
  created: Highlight,
  edits?: HighlightCreatePayload['pendingEdits'],
): Promise<void> {
  const cached = await offlineService.getHighlights(bookId, scope)

  if (!cached)
    return

  const highlight = { ...created, ...edits }
  const updated = cached.map(item => item.id === tempId ? highlight : item)

  if (!updated.some(item => item.id === created.id))
    updated.push(highlight)

  await offlineService.saveHighlights(bookId, updated, scope).catch(() => {})
}

async function completeHighlightCreation(record: OutboxMutationRecord, payload: HighlightCreatePayload, created: Highlight): Promise<void> {
  const followup = await offlineDb.transaction('rw', offlineDb.outboxMutations, async () => {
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

    const edits = current.payload.pendingEdits

    if (!edits || Object.keys(edits).length === 0) {
      await offlineDb.outboxMutations.delete(record.id!)

      return { edits: undefined }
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

    return { edits }
  })

  if (followup && getCacheScope() === record.scope) {
    await reconcileCreatedHighlightInCache(
      record.scope,
      payload.data.bookId,
      payload.tempId,
      created,
      followup.edits,
    ).catch(() => {})
  }
}

export async function replayHighlight(record: OutboxMutationRecord<'highlights.create' | 'highlights.update' | 'highlights.delete'>) {
  switch (record.type) {
    case 'highlights.create': {
      const payload = record.payload
      const raw = await api.highlights.create(payload.data, { idempotencyKey: resolveIdempotencyKey(record) })
      const created = applyAcl(HighlightSchema, raw, 'outbox.highlights.create()')
      await completeHighlightCreation(record, payload, created)

      return
    }
    case 'highlights.update': {
      const payload = record.payload
      await api.highlights.update(payload.id, payload.data)

      return
    }
    case 'highlights.delete': {
      const payload = record.payload
      await api.highlights.delete(payload.id)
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

export const highlightQueue = {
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

        if (existingCreate?.id === undefined || existingCreate.type !== 'highlights.create')
          return

        const prev = existingCreate.payload
        const edits = highlightEdits(data)
        const payload = existingCreate.createStarted || existingCreate.attempts > 0
          ? { ...prev, pendingEdits: { ...prev.pendingEdits, ...edits } }
          : { ...prev, data: { ...prev.data, ...edits } }
        await offlineDb.outboxMutations.update(existingCreate.id, {
          payload: cloneForStorage(payload),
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
    const prevData = existing?.type === 'highlights.update' ? existing.payload.data : {}
    const payload: HighlightUpdatePayload = { id, data: { ...prevData, ...data } }

    await upsertCoalescedMutation(scope, dedupeKey, { type: 'highlights.update', payload })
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
    await upsertCoalescedMutation(scope, `highlights.delete:${id}`, { type: 'highlights.delete', payload })
  },
}
