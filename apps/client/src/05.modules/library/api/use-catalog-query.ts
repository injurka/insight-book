import type { Book } from '~/01.shared/types/models'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useRepos } from '~/03.domain/repositories'

export function useCatalogQuery() {
  const { trackEvent } = useTracking()
  const repos = useRepos()
  const publicBooks = shallowRef<Book[]>([])
  const publicTotal = ref(0)
  const publicPage = ref(1)
  const publicLimit = ref(20)
  const publicLanguages = ref<string[]>([])
  const publicError = ref(false)
  const isPublicBooksLoading = ref(false)
  let catalogRequest: AbortController | undefined
  let lastCatalog = ''
  let catalogLoadedAt = 0
  onScopeDispose(() => catalogRequest?.abort())

  const publicHasMore = computed(() => publicBooks.value.length < publicTotal.value)

  onScopeDispose(registerSessionCleanup(() => {
    catalogRequest?.abort()
    lastCatalog = ''
    publicLanguages.value = []
    publicError.value = false
    isPublicBooksLoading.value = false
    publicBooks.value = []
    publicTotal.value = 0
    publicPage.value = 1
    publicLimit.value = 20
  }))

  function catalogParams(
    page: number,
    tag?: string,
    search?: string,
    lang?: string,
  ) {
    const q = new URLSearchParams({ page: String(page) })

    if (tag)
      q.set('tag', tag)

    if (search) {
      q.set('search', search)
      trackEvent('public_book_search', { query: search })
    }

    if (lang)
      q.set('lang', lang)

    return q.toString()
  }

  function applyCatalogPage(res: Awaited<ReturnType<typeof repos.book.getPublic>>) {
    const ids = new Set(publicBooks.value.map(book => book.id))
    const added = res.data.filter(book => !ids.has(book.id))
    publicBooks.value = [...publicBooks.value, ...added]
    publicLanguages.value = res.languages ?? [...new Set([...publicLanguages.value, ...added.map(book => book.language)])]
    publicTotal.value = added.length ? res.total : publicBooks.value.length
    publicPage.value = res.page
    publicLimit.value = res.limit
  }

  function hasFreshCatalog(key: string) {
    return !publicError.value && publicBooks.value.length > 0 && lastCatalog === key && Date.now() - catalogLoadedAt < 120_000
  }

  function beginCatalogRequest(append: boolean) {
    catalogRequest?.abort()
    catalogRequest = new AbortController()
    const { signal } = catalogRequest
    publicError.value = false
    isPublicBooksLoading.value = true

    if (!append) {
      publicBooks.value = []
      publicPage.value = 1
      publicTotal.value = 0
    }

    return signal
  }

  async function fetchPublicBooks(
    page: number,
    tag?: string,
    search?: string,
    lang?: string,
    append = false,
    reuse?: boolean,
  ) {
    const catalog = JSON.stringify([tag, search, lang])

    if (reuse && hasFreshCatalog(catalog))
      return

    if (append && isPublicBooksLoading.value)
      return

    const signal = beginCatalogRequest(append)

    try {
      const params = catalogParams(
        page,
        tag,
        search,
        lang,
      )
      const res = await repos.book.getPublic(params, { signal })

      if (signal.aborted)
        return

      lastCatalog = catalog
      catalogLoadedAt = Date.now()
      applyCatalogPage(res)
    }
    catch {
      if (!signal.aborted)
        publicError.value = true
    }
    finally {
      if (!signal.aborted)
        isPublicBooksLoading.value = false
    }
  }

  return {
    publicBooks,
    publicLanguages,
    publicError,
    publicTotal,
    publicPage,
    publicLimit,
    publicHasMore,
    isPublicLoading: isPublicBooksLoading,
    fetchPublicBooks,
  }
}
