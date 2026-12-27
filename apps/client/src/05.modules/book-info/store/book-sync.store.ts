import type { SyncProgressNotificationOptions } from '../model/sync-notifications'
import type { BookSyncOptions } from '../services/book-sync-model'
import { useQueryCache } from '@pinia/colada'
import { captureQueryScope, queryKeys, scopedQueryFilter } from '~/01.shared/lib/query-keys'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { registerBookCoverUrl, useBookStore } from '~/03.domain/book'
import { useBookSync } from '../services/book-sync.service'

export const useBookSyncStore = defineStore('book-sync', () => {
  const queryCache = useQueryCache()
  const shelf = useBookStore()
  const { startWholeBookSync: runWholeBookSync, clearSync, ...sync } = useBookSync((id, blob) => {
    if (shelf.findBook(id))
      shelf.patchBook(id, { localCoverUrl: registerBookCoverUrl(id, blob) })
  })
  onScopeDispose(registerSessionCleanup(clearSync))
  onScopeDispose(clearSync)

  async function startWholeBookSync(bookId: number, options: BookSyncOptions, notificationOptions?: SyncProgressNotificationOptions) {
    const book = shelf.findBook(bookId)
    const isCurrent = captureQueryScope()

    if (!book)
      return

    await runWholeBookSync(book, options, notificationOptions)

    if (isCurrent())
      void queryCache.invalidateQueries(scopedQueryFilter(queryKeys.books.sentenceCoverage(bookId)))
  }

  return { ...sync, startWholeBookSync }
})
