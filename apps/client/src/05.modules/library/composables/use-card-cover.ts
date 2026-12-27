import type { Book } from '~/01.shared/types/models'
import { computed, shallowRef, watch } from 'vue'
import { useRepos } from '~/03.domain/repositories'

type BookRepo = ReturnType<typeof useRepos>['book']
type Batch = Map<number, Array<(blob?: Blob) => void>>
const batches = new WeakMap<BookRepo, Batch>()

// Only mounted cards subscribe. The virtual grid already supplies the overscan.
function requestCover(repo: BookRepo, bookId: number) {
  let batch = batches.get(repo)

  if (!batch) {
    const current: Batch = new Map()
    batch = current
    batches.set(repo, current)
    queueMicrotask(async () => {
      batches.delete(repo)
      const covers = await repo.getLocalCovers([...current.keys()]).catch(() => new Map<number, Blob>())

      for (const [id, listeners] of current) {
        for (const notify of listeners)
          notify(covers.get(id))
      }
    })
  }

  const listeners = batch.get(bookId) ?? []
  batch.set(bookId, listeners)

  return new Promise<Blob | undefined>(resolve => listeners.push(resolve))
}

export function useCardCover(book: () => Book) {
  const { book: repo } = useRepos()
  const url = shallowRef<string>()

  watch([() => book().id, () => book().coverUrl, () => book().localCoverUrl], async ([id, remote, local], _, cleanup) => {
    url.value = undefined

    if (local || !remote)
      return

    let stale = false
    cleanup(() => {
      stale = true

      if (url.value)
        URL.revokeObjectURL(url.value)
    })

    const blob = await requestCover(repo, id)

    if (!stale && blob)
      url.value = URL.createObjectURL(blob)
  }, { immediate: true })

  return computed(() => book().localCoverUrl || url.value || book().coverUrl)
}
