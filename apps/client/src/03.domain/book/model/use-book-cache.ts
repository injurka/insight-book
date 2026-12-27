import type { Book } from '~/01.shared/types/models'
import { useQueryCache } from '@pinia/colada'
import { captureQueryScope, queryKeys, scopedQueryFilter, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { useRepos } from '~/03.domain/repositories'

export const shelfKey = () => scopedQueryKey(queryKeys.books.all)
export const detailsKey = (id: number | null) => scopedQueryKey(queryKeys.books.byId(id))

/** All changes are immutable. Never turn a list summary into a full details response. */
export function useBookCache() {
  const cache = useQueryCache()
  const { book: repository } = useRepos()

  function findBook(id: number) {
    return cache.getQueryData<Book | null>(detailsKey(id))
      ?? cache.getQueryData<Book[]>(shelfKey())?.find(book => book.id === id)
  }

  function patchBook(id: number, patch: Partial<Book>) {
    const shelf = cache.getQueryData<Book[]>(shelfKey())
    const details = cache.getQueryData<Book | null>(detailsKey(id))

    if (shelf?.some(book => book.id === id)) {
      cache.cancelQueries({ key: shelfKey(), exact: true })
      cache.setQueryData(shelfKey(), shelf.map(book => book.id === id ? { ...book, ...patch } : book))
    }

    if (details) {
      cache.cancelQueries({ key: detailsKey(id), exact: true })
      const next = { ...details, ...patch }
      cache.setQueryData(detailsKey(id), next)

      return next
    }
  }

  async function commitBook(id: number, patch: Partial<Book>, refresh = true) {
    const isCurrent = captureQueryScope()

    if (!findBook(id))
      return

    patchBook(id, patch)
    await repository.patchLocalBook(id, patch).catch(() => {})

    if (refresh && isCurrent()) {
      void cache.invalidateQueries({ key: shelfKey(), exact: true })
      void cache.invalidateQueries({ key: detailsKey(id), exact: true })
    }
  }

  async function addBook(book: Book) {
    const key = shelfKey()
    cache.cancelQueries({ key, exact: true })
    const books = cache.getQueryData<Book[]>(key) ?? []
    cache.setQueryData(key, [book, ...books.filter(item => item.id !== book.id)])
    await cache.invalidateQueries({ key, exact: true })
  }

  async function removeBook(id: number) {
    const key = shelfKey()
    const isCurrent = captureQueryScope()
    const related = [queryKeys.books.byId(id), queryKeys.toc(id), queryKeys.highlights(id)].map(scopedQueryFilter)
    cache.cancelQueries({ key, exact: true })
    const books = cache.getQueryData<Book[]>(key) ?? []
    cache.setQueryData(key, books.filter(book => book.id !== id))

    for (const filter of related) {
      cache.cancelQueries(filter)
      void cache.invalidateQueries(filter, false)
    }

    // Give observers a chance to detach after the selection has been cleared.
    await nextTick()

    for (const filter of related) {
      for (const entry of cache.getEntries({ ...filter, active: false }))
        cache.remove(entry)
    }

    if (isCurrent()) {
      void cache.invalidateQueries({ key, exact: true })
      void cache.invalidateQueries(scopedQueryFilter(queryKeys.dictionary.all))
    }
  }

  function replaceToc(id: number, toc: NonNullable<Book['toc']>) {
    const key = scopedQueryKey(queryKeys.toc(id))
    cache.cancelQueries({ key, exact: true })
    cache.setQueryData(key, toc)

    return repository.saveLocalToc(id, toc).catch(() => {})
  }

  return {
    findBook,
    patchBook,
    commitBook,
    addBook,
    removeBook,
    replaceToc,
  }
}
