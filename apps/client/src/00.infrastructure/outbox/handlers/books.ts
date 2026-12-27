import type { BookProgressPayload, OutboxMutationRecord } from '~/00.infrastructure/database/outbox-schema'
import type { Book } from '~/01.shared/types/models'
import { cacheBookPosition, pendingRemovals } from '~/00.infrastructure/database/offline-book'
import { cloneForStorage, offlineDb } from '~/00.infrastructure/database/offline-db'
import { getCacheScope } from '~/00.infrastructure/database/offline.service'
import { api } from '~/00.infrastructure/http/api.service'
import { matchingRevision, upsertCoalescedMutation } from '~/00.infrastructure/outbox/queue'

export async function replayBookProgress(record: OutboxMutationRecord<'book.progress'>): Promise<void> {
  const payload = record.payload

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

export const bookQueue = {
  async pendingBookPages() {
    const scope = getCacheScope()
    const pages = new Map<number, number>()

    if (scope) {
      const rows = await offlineDb.outboxMutations.where('scope').equals(scope).sortBy('id')

      for (const row of rows) {
        if (row.type !== 'book.progress')
          continue

        const { bookId, data } = row.payload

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

        const prevData = existing?.type === 'book.progress' ? existing.payload.data : {}
        const merged: BookProgressPayload = {
          bookId,
          data: { ...prevData, ...data },
        }

        await upsertCoalescedMutation(scope, dedupeKey, { type: 'book.progress', payload: merged })
      },
    )
  },
}
