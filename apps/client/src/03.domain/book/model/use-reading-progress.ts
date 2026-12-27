import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useRepos } from '~/03.domain/repositories'
import { useBookStore } from './book.store'

/** Queue every position durably. Only the network flush is debounced. */
export function useReadingProgress() {
  const repos = useRepos()
  const books = useBookStore()
  let progressTimer: ReturnType<typeof setTimeout> | null = null
  const progressWrites = new Map<number, Promise<boolean>>()

  function resetProgress() {
    if (progressTimer)
      clearTimeout(progressTimer)

    progressWrites.clear()
  }

  async function flushReadingProgress() {
    if (progressTimer)
      clearTimeout(progressTimer)

    const writes = [...progressWrites]

    if (!writes.length)
      return

    await Promise.all(writes.map(([, write]) => write))
    let queued = false

    for (const [id, write] of writes) {
      if (progressWrites.get(id) !== write)
        continue

      progressWrites.delete(id)
      queued = await write || queued
    }

    // The outbox serializes flushes and preserves newer revisions in flight.
    if (queued)
      await repos.book.flushProgress().catch(error => console.warn('[Reader] Progress sync deferred:', error))
  }

  function updateReadingProgress(bookId: number, pageNum: number) {
    const isCurrent = captureQueryScope()
    books.patchBook(bookId, { currentPage: pageNum })

    const write = repos.book.queueProgress(bookId, pageNum).then(() => true).catch(async () => {
      // If IndexedDB is unavailable, still attempt an online save.
      if (isCurrent() && progressWrites.get(bookId) === write) {
        try {
          await repos.book.updateInfo(bookId, { currentPage: pageNum })
        }
        catch (error) {
          console.warn('[Reader] Failed to save progress:', error)
        }
      }

      return false
    })
    progressWrites.set(bookId, write)

    if (progressTimer)
      clearTimeout(progressTimer)

    progressTimer = setTimeout(flushReadingProgress, 1500)
  }

  function onVisibilityChange() {
    if (document.hidden)
      void flushReadingProgress()
  }

  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', flushReadingProgress)

  onScopeDispose(registerSessionCleanup(resetProgress))
  onScopeDispose(() => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', flushReadingProgress)
    resetProgress()
  })

  return { updateReadingProgress, flushReadingProgress }
}
