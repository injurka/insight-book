import type { PageDictEntry, PagePayload, TocItem } from '~/01.shared/types/models'
import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { useQuery } from '@pinia/colada'
import { queryKeys, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useBookStore } from '~/03.domain/book'
import { useRepos } from '~/03.domain/repositories'

/** One reading context per Pinia instance, shared by the reader and analysis. */
export const useReadingStore = defineStore('reading', () => {
  const repos = useRepos()
  const books = useBookStore()
  const currentBook = computed(() => books.currentBookInfo)
  const currentPage = shallowRef<PagePayload | null>(null)

  const currentPageDictionary = shallowRef<Record<string, PageDictEntry>>({})

  const tocBookId = ref<number | null>(null)

  const {
    data: tocQueryData,
    refetch: refetchTocQuery,
  } = useQuery<TocItem[]>({
    key: () => scopedQueryKey(queryKeys.toc.byBookId(tocBookId.value)),
    query: async ({ signal }) => {
      const id = tocBookId.value

      if (!id)
        return []

      return repos.book.getToc(id, signal)
    },
    enabled: false,
  })

  const currentToc = computed(() => currentBook.value?.id === tocBookId.value ? tocQueryData.value ?? [] : [])

  async function fetchToc(bookId: number) {
    tocBookId.value = bookId

    await refetchTocQuery()
  }

  function resetPage() {
    currentPage.value = null
    currentPageDictionary.value = {}
    tocBookId.value = null
  }

  async function updateDictionaryEntry(word: string, language: string, entry: PageDictEntry) {
    const book = currentBook.value
    const page = currentPage.value

    if (!book || !page || page.bookId !== book.id || language !== normalizeLanguageCode(book.language))
      return

    currentPageDictionary.value = { ...currentPageDictionary.value, [word]: entry }
    await repos.book.saveLocalPageDictionary(book.id, page.pageNum, currentPageDictionary.value).catch(() => {})
  }

  watch(() => currentBook.value?.id, (id) => {
    if (currentPage.value && currentPage.value.bookId !== id)
      resetPage()
  }, { flush: 'sync' })

  onScopeDispose(registerSessionCleanup(resetPage))

  return {
    currentBook,
    currentPage,
    currentPageDictionary,
    currentToc,
    tocBookId,
    fetchToc,
    resetPage,
    updateDictionaryEntry,
  }
})
