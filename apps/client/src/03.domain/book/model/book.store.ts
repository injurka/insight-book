import type { Book } from '~/01.shared/types/models'
import { useQuery, useQueryCache } from '@pinia/colada'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { useScopedMutation } from '~/01.shared/composables/use-scoped-mutation'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useRepos } from '~/03.domain/repositories'
import { useAuthStore } from '~/03.domain/session'
import { attachCachedCover, revokeAllBookCoverUrls, revokeBookCoverUrl } from '../lib/book-cover.service'
import { detailsKey, shelfKey, useBookCache } from './use-book-cache'

export const useBookStore = defineStore('books', () => {
  const { book: repository } = useRepos()
  const auth = useAuthStore()
  const { trackEvent } = useTracking()
  const queryCache = useQueryCache()
  const cache = useBookCache()
  const selectedId = ref<number | null>(null)
  const reading = ref(false)
  const deletingId = ref<number | null>(null)
  const enabled = computed(() => !!auth.user || auth.isSingleMode)

  const shelf = useQuery<Book[]>({
    key: shelfKey,
    query: ({ signal }) => repository.list(signal),
    enabled,
  })
  const books = computed(() => enabled.value ? shelf.data.value ?? [] : [])
  const isInitialized = computed(() => enabled.value ? shelf.status.value !== 'pending' : !auth.isAuthRefreshing)

  // Keep the null detail key distinct from the list, including while signed out.
  const details = useQuery<Book | null>({
    key: () => detailsKey(selectedId.value),
    enabled: () => selectedId.value !== null && selectedId.value !== deletingId.value && !reading.value,
    query: async ({ signal }) => {
      const id = selectedId.value

      if (id === null || id === deletingId.value)
        return null

      const isCurrent = captureQueryScope()
      const info = await repository.getInfo(id, { signal })

      if (!info || signal.aborted || !isCurrent())
        return null

      const result = { ...info }
      await attachCachedCover(result, repository, () => isCurrent() && !signal.aborted)

      return result
    },
  })

  const currentBookInfo = computed(() => {
    const id = selectedId.value

    if (id === null)
      return null

    if (reading.value)
      return books.value.find(book => book.id === id) ?? details.data.value ?? null

    return details.data.value ?? null
  })
  const hasLoadedBookInfo = computed(() => selectedId.value !== null && details.status.value !== 'pending')

  function selectForReading(book: Book) {
    if (deletingId.value === book.id)
      return false

    if (!books.value.some(item => item.id === book.id))
      queryCache.setQueryData(detailsKey(book.id), book)

    reading.value = true
    selectedId.value = book.id

    return true
  }

  async function fetchBookInfo(id: number) {
    if (deletingId.value === id)
      return

    const refresh = selectedId.value === id
    reading.value = false
    selectedId.value = id

    if (refresh)
      await details.refetch()
  }

  async function fetchBooks() {
    await shelf.refetch()
  }

  const start = useScopedMutation((id: number) => repository.startReading(id), async (_, id) => {
    trackEvent('public_book_downloaded', { bookId: id })
    cache.patchBook(id, { currentPage: 1 })

    if (enabled.value)
      await fetchBooks()
  })

  async function resolveReaderBook(id: number) {
    const isCurrent = captureQueryScope()
    const canRead = () => isCurrent() && deletingId.value !== id

    if (!books.value.length)
      await fetchBooks()

    if (!canRead())
      return null

    const saved = books.value.find(book => book.id === id)

    if (saved)
      return saved

    const info = await repository.getInfo(id)

    if (!canRead() || !info)
      return null

    if (!info.isPublic || info.currentPage !== null)
      return info

    await start.mutateAsync(id)

    return canRead() ? books.value.find(book => book.id === id) ?? { ...info, currentPage: 1 } : null
  }

  const removal = useScopedMutation((id: number) => repository.delete(id), async (_, id) => {
    revokeBookCoverUrl(id)

    if (selectedId.value === id)
      selectedId.value = null

    await cache.removeBook(id)
    trackEvent('book_deleted')
  })

  async function deleteBook(id: number) {
    if (deletingId.value !== null)
      return

    const isCurrent = captureQueryScope()
    deletingId.value = id
    queryCache.cancelQueries({ key: detailsKey(id), exact: true })

    try {
      await removal.mutateAsync(id)
    }
    finally {
      if (isCurrent())
        deletingId.value = null
    }
  }

  onScopeDispose(registerSessionCleanup(() => {
    selectedId.value = null
    reading.value = false
    deletingId.value = null
    revokeAllBookCoverUrls()
  }))

  return {
    books,
    booksError: shelf.error,
    bookInfoError: details.error,
    currentBookInfo,
    hasLoadedBookInfo,
    isInitialized,
    isDeletingBook: computed(() => deletingId.value !== null),
    isLoading: computed(() => shelf.isLoading.value || details.isLoading.value || start.isLoading.value || deletingId.value !== null),
    fetchBooks,
    fetchBookInfo,
    deleteBook,
    startReadingPublicBook: start.mutateAsync,
    resolveReaderBook,
    selectForReading,
    ...cache,
  }
})
