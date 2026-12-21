import type { SyncProgressNotificationOptions } from '../model'
import type { BookSyncOptions } from '../services/book-sync.service'
import type { Book, BookStats, UploadProgress } from '~/01.shared/types/models'
import { useMutation, useQuery, useQueryCache } from '@pinia/colada'
import { v4 as uuidv4 } from 'uuid'
import { useRepos } from '~/00.plugins/di'
import { useTracking } from '~/01.shared/composables/use-tracking'
import { queryKeys, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { registerLibraryAnalysisContext } from '~/01.shared/store/analysis/analysis-context'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { attachCachedCover, revokeAllBookCoverUrls, revokeBookCoverUrl } from '../services/book-cover.service'
import {
  cancelSync,
  startWholeBookSync as runWholeBookSync,
} from '../services/book-sync.service'

export const useLibraryStore = defineStore('library', () => {
  const { trackEvent } = useTracking()
  const queryCache = useQueryCache()
  const repos = useRepos()
  const authStore = useAuthStore()

  const books = shallowRef<Book[]>([])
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

  const currentBookInfo = ref<Book | null>(null)
  const currentBookId = ref<number | null>(null)
  const deletingBookId = ref<number | null>(null)
  const isDeletingBook = computed(() => deletingBookId.value !== null)

  registerLibraryAnalysisContext({
    getCurrentBookInfo: () => currentBookInfo.value,
  })

  /** Данные книги для текущего id получены из `/api/books/:id/info`. */
  const hasLoadedBookInfo = ref(false)

  const isInitialized = ref(false)
  const isAnalyzingBook = ref(false)
  const isAnalyzingVocab = ref(false)

  const unregisterSessionCleanup = registerSessionCleanup(() => {
    cancelSync()
    books.value = []
    catalogRequest?.abort()
    lastCatalog = ''
    publicLanguages.value = []
    publicError.value = false
    isPublicBooksLoading.value = false
    publicBooks.value = []
    publicTotal.value = 0
    publicPage.value = 1
    currentBookInfo.value = null
    currentBookId.value = null
    hasLoadedBookInfo.value = false
    isInitialized.value = false
    revokeAllBookCoverUrls()
  })
  onScopeDispose(unregisterSessionCleanup)

  // --- QUERY: Books List ---
  const {
    data: booksData,
    error: booksError,
    isLoading: isBooksLoading,
    refetch: refetchBooks,
    status: booksStatus,
  } = useQuery<Book[]>({
    key: () => scopedQueryKey(queryKeys.books.all),
    query: async () => repos.book.list(),
    enabled: () => !!authStore.user || authStore.isSingleMode,
  })

  watch([booksData, isBooksLoading, booksStatus, () => authStore.user, () => authStore.isSingleMode, () => authStore.isAuthRefreshing], ([newBooks, loading, status, user, isSingleMode, isAuthRefreshing]) => {
    if (newBooks) {
      books.value = [...newBooks]
    }
    else if (!user && !isSingleMode && !isAuthRefreshing) {
      books.value = []
      revokeAllBookCoverUrls()
    }

    const isQueryEnabled = !!user || isSingleMode

    if (!loading && (status !== 'pending' || (!isQueryEnabled && !isAuthRefreshing))) {
      isInitialized.value = true
    }
  }, { immediate: true })

  async function fetchBooks() {
    await refetchBooks()
  }

  // --- QUERY: Public Books ---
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

  // --- QUERY: Book Info ---
  const {
    data: bookInfoData,
    error: bookInfoError,
    isLoading: isBookInfoLoading,
    refetch: refetchBookInfo,
  } = useQuery<Book | null>({
    // ВАЖНО: key через byId() (['books', null] при отсутствии id), а НЕ queryKeys.books(null),
    // который коллапсирует в ['books'] — тот же ключ, что у квери списка книг (queryKeys.books.all).
    // colada-кэш хранит один entry на keyHash и перезаписывает entry.options при каждом useQuery
    // с тем же ключом: options книжной инфы (enabled: currentBookId !== null, query: getInfo)
    // затирали options списка, из-за чего invalidateQueries(books.all) в auth.store отменял
    // in-flight запрос списка и НЕ перезапускал его (enabled=false) → «Библиотека пуста».
    key: () => scopedQueryKey(queryKeys.books.byId(currentBookId.value)),
    query: async ({ signal }) => {
      const id = currentBookId.value

      if (!id || id === deletingBookId.value)
        return null

      return repos.book.getInfo(id, { signal })
    },
    enabled: () => currentBookId.value !== null && currentBookId.value !== deletingBookId.value,
  })

  watch(bookInfoData, async (newInfo) => {
    if (newInfo && newInfo.id === currentBookId.value) {
      // Сначала прикрепляем локальную обложку, потом атомарно обновляем стейт,
      // чтобы src обложки не менялся сразу после рендера.
      await attachCachedCover(newInfo)

      if (newInfo.id !== currentBookId.value)
        return

      currentBookInfo.value = newInfo
      hasLoadedBookInfo.value = true
    }
  })

  // При ошибке запроса прекращаем показывать скелетон.
  watch(bookInfoError, (err) => {
    if (err)
      hasLoadedBookInfo.value = true
  })

  async function fetchBookInfo(id: number) {
    if (id === deletingBookId.value)
      return

    if (currentBookId.value !== id) {
      currentBookInfo.value = null
      currentBookId.value = id
      hasLoadedBookInfo.value = false
    }
    else {
      // Сохраняем открытые диалоги при фоновом обновлении текущей книги.
      hasLoadedBookInfo.value = currentBookInfo.value?.id === id

      try {
        await refetchBookInfo()
      }
      finally {
        if (currentBookId.value === id)
          hasLoadedBookInfo.value = true
      }
    }
  }

  // --- MUTATION: Start Reading Public Book ---
  const { mutateAsync: startReadingPublicBookMutation, isLoading: isStartingReading } = useMutation({
    mutation: async (id: number) => repos.book.startReading(id),
    async onSuccess(_, id) {
      trackEvent('public_book_downloaded', { bookId: id })

      if (currentBookInfo.value?.id === id)
        currentBookInfo.value.currentPage = 1

      const authStore = useAuthStore()

      if (authStore.user || authStore.isSingleMode)
        await refetchBooks()
    },
  })

  async function startReadingPublicBook(id: number) {
    await startReadingPublicBookMutation(id)
  }

  // --- MUTATION: Update Book Info ---
  async function invalidateChangedOcr(id: number, listBook: Book | undefined, data: Partial<Book>) {
    const previous = currentBookInfo.value?.id === id ? currentBookInfo.value : listBook

    if (previous?.type === 'manga' && (
      (data.language !== undefined && data.language !== previous.language)
      || (data.textDirection !== undefined && data.textDirection !== previous.textDirection)
    )) {
      await repos.book.invalidateMangaOcr(id).catch(() => {})
      previous.analyzedPages = 0
    }
  }

  const { mutateAsync: updateBookInfoMutation, isLoading: isUpdatingInfo } = useMutation({
    mutation: async ({ id, data }: { id: number, data: Partial<Book> }) => repos.book.updateInfo(id, data),
    async onSuccess(_, { id, data }) {
      // Keep the draft in the dialog until the server confirms the change.
      const listBook = books.value.find(b => b.id === id)
      await invalidateChangedOcr(id, listBook, data)

      if (listBook) {
        Object.assign(listBook, data)
        books.value = [...books.value]
      }

      if (currentBookInfo.value?.id === id)
        Object.assign(currentBookInfo.value, data)

      void queryCache.invalidateQueries({ key: scopedQueryKey(queryKeys.books(id)) })

      const keys = Object.keys(data)
      const isOnlyProgressUpdate = keys.length > 0 && keys.every(k => k === 'currentPage' || k === 'lastReadPosition' || k === 'updatedAt')

      if (!isOnlyProgressUpdate)
        queryCache.invalidateQueries({ key: queryKeys.books.all })

      if (currentBookInfo.value?.id === id)
        await repos.book.saveLocalBookInfo(id, currentBookInfo.value)
    },
  })

  async function updateBookInfo(id: number, data: Partial<Book>) {
    await updateBookInfoMutation({ id, data })
  }

  // --- MUTATION: Full Book Analysis ---
  const { mutateAsync: analyzeFullBookMutation } = useMutation({
    mutation: async (id: number) => repos.book.analyzeBook(id),
    async onSuccess(res, id) {
      if (currentBookInfo.value && currentBookInfo.value.id === id) {
        currentBookInfo.value.stats = res.stats
        await repos.book.saveLocalBookInfo(id, currentBookInfo.value)
      }

      queryCache.invalidateQueries({ key: queryKeys.books.all })
      queryCache.invalidateQueries({ key: queryKeys.books(id) })
    },
  })

  async function analyzeFullBook(id: number) {
    isAnalyzingBook.value = true
    trackEvent('book_full_analysis_started', { bookId: id })

    try {
      await analyzeFullBookMutation(id)
    }
    finally {
      isAnalyzingBook.value = false
    }
  }

  // --- MUTATION: Vocabulary Analysis ---
  const { mutateAsync: analyzeVocabularyMutation } = useMutation({
    mutation: async (id: number) => repos.book.analyzeVocabulary(id),
    async onSuccess(res, id) {
      if (currentBookInfo.value?.id === id) {
        if (!currentBookInfo.value.stats)
          currentBookInfo.value.stats = {} as BookStats

        currentBookInfo.value.stats.posDistribution = res.lexicalStats.posDistribution
        currentBookInfo.value.stats.topWords = res.lexicalStats.topWords
        currentBookInfo.value.stats.lexicalDiversity = res.lexicalStats.lexicalDiversity
        currentBookInfo.value.stats.totalWords = res.lexicalStats.totalWords
        currentBookInfo.value.stats.totalSentences = res.lexicalStats.totalSentences
        await repos.book.saveLocalBookInfo(id, currentBookInfo.value)
      }

      queryCache.invalidateQueries({ key: queryKeys.books.all })
      queryCache.invalidateQueries({ key: queryKeys.books(id) })
    },
  })

  async function analyzeVocabulary(id: number) {
    isAnalyzingVocab.value = true
    trackEvent('vocabulary_analysis_started', { bookId: id })

    try {
      await analyzeVocabularyMutation(id)
    }
    finally {
      isAnalyzingVocab.value = false
    }
  }

  // --- MUTATION: Update Cover ---
  const { mutateAsync: updateBookCoverMutation, isLoading: isUpdatingCover } = useMutation({
    mutation: async ({ id, file }: { id: number, file: File }) => repos.book.updateCover(id, file),
    async onSuccess(res, { id }) {
      revokeBookCoverUrl(id)

      if (currentBookInfo.value && currentBookInfo.value.id === id) {
        currentBookInfo.value.coverUrl = res.coverUrl
        currentBookInfo.value.localCoverUrl = undefined
        await repos.book.saveLocalBookInfo(id, currentBookInfo.value)
      }

      const listBook = books.value.find(b => b.id === id)

      if (listBook) {
        listBook.coverUrl = res.coverUrl
        listBook.localCoverUrl = undefined
      }

      queryCache.invalidateQueries({ key: queryKeys.books.all })
      queryCache.invalidateQueries({ key: queryKeys.books(id) })
    },
  })

  async function updateBookCover(id: number, file: File) {
    await updateBookCoverMutation({ id, file })
  }

  // --- MUTATION: Update Stats ---
  const { mutateAsync: updateBookStatsMutation, isLoading: isUpdatingStats } = useMutation({
    mutation: async ({ id, data }: { id: number, data: Partial<BookStats> }) => repos.book.updateStats(id, data),
    async onSuccess(res, { id }) {
      if (currentBookInfo.value && currentBookInfo.value.id === id) {
        currentBookInfo.value.stats = res.stats
        await repos.book.saveLocalBookInfo(id, currentBookInfo.value)
      }

      queryCache.invalidateQueries({ key: queryKeys.books.all })
      queryCache.invalidateQueries({ key: queryKeys.books(id) })
    },
  })

  async function updateBookStats(id: number, data: Partial<BookStats>) {
    await updateBookStatsMutation({ id, data })
  }

  // --- MUTATION: Upload Book ---
  const { mutateAsync: uploadBookMutation, isLoading: isUploadingBook } = useMutation({
    mutation: async ({ file, onUploadProgress }: { file: File, onUploadProgress?: (progress: UploadProgress) => void }) => repos.book.upload(file, onUploadProgress),
    async onSuccess(res, { file }) {
      const book = 'book' in res ? res.book : (res as unknown as Book)
      const ext = file.name.split('.').pop()?.toLowerCase() || 'unknown'

      if (book) {
        const booksKey = scopedQueryKey(queryKeys.books.all)
        queryCache.cancelQueries({ key: booksKey })
        const nextBooks = [book, ...books.value.filter(b => b.id !== book.id)]
        books.value = nextBooks
        queryCache.setQueryData(booksKey, nextBooks)
        await queryCache.invalidateQueries({ key: booksKey })
      }

      const sizeMeta = file.size < 1_048_576
        ? { size_kb: Math.max(1, Math.round(file.size / 1024)) }
        : { size_mb: Math.round((file.size / 1_048_576) * 10) / 10 }

      trackEvent('book_uploaded', { format: ext, ...sizeMeta })

      return book
    },
  })

  async function uploadBook(file: File, onUploadProgress?: (progress: UploadProgress) => void) {
    const res = await uploadBookMutation({ file, onUploadProgress })

    return 'book' in res ? res.book : (res as unknown as Book)
  }

  // --- MUTATION: Create Custom Manga ---
  const { mutateAsync: createCustomMangaMutation, isLoading: isCreatingManga } = useMutation({
    mutation: async (params: { title: string, author: string, language: string, requestId: string }) =>
      repos.book.createCustomManga({ ...params, type: 'manga' }),
    async onSuccess(res, params) {
      const booksKey = scopedQueryKey(queryKeys.books.all)
      queryCache.cancelQueries({ key: booksKey })
      const nextBooks = [res.book, ...books.value.filter(b => b.id !== res.book.id)]
      books.value = nextBooks
      queryCache.setQueryData(booksKey, nextBooks)
      await queryCache.invalidateQueries({ key: booksKey })
      trackEvent('custom_manga_created', { language: params.language })

      return res.book
    },
  })

  async function createCustomManga(
    title: string,
    author: string,
    language: string,
    requestId: string = uuidv4(),
  ) {
    const res = await createCustomMangaMutation({ title, author, language, requestId })

    return res.book
  }

  // --- MUTATION: Upload Manga Chapter ---
  const { mutateAsync: uploadMangaChapterMutation, isLoading: isUploadingChapter } = useMutation({
    mutation: async ({ bookId, fd }: { bookId: number, fd: FormData }) => repos.book.appendMangaChapter(bookId, fd),
    async onSuccess(res, { bookId }) {
      const appended = res.book
      const toc = appended.toc ?? []
      const existing = books.value.find(b => b.id === bookId)

      if (existing)
        Object.assign(existing, appended)

      if (currentBookInfo.value?.id === bookId) {
        Object.assign(currentBookInfo.value, appended)
        await repos.book.saveLocalBookInfo(bookId, currentBookInfo.value).catch(() => {})
      }

      const tocKey = scopedQueryKey(queryKeys.toc(bookId))
      queryCache.cancelQueries({ key: tocKey })
      queryCache.setQueryData(tocKey, toc)
      await repos.book.saveLocalToc(bookId, toc).catch(() => {})
      await queryCache.invalidateQueries({ key: queryKeys.books.all })

      return res.book
    },
  })

  async function uploadMangaChapter(
    bookId: number,
    chapterTitle: string,
    files: File[],
    requestId: string = uuidv4(),
  ) {
    const fd = new FormData()
    fd.append('requestId', requestId)
    fd.append('chapterTitle', chapterTitle)
    files.forEach(f => fd.append('files', f))

    return uploadMangaChapterMutation({ bookId, fd })
  }

  // --- MUTATION: Delete Book ---
  const { mutateAsync: deleteBookMutation } = useMutation({
    mutation: async (id: number) => {
      const session = scopedQueryKey(queryKeys.books.all).at(-1)
      await repos.book.delete(id)

      return session
    },
    async onSuccess(session, id) {
      if (session !== scopedQueryKey(queryKeys.books.all).at(-1))
        return

      revokeBookCoverUrl(id)
      const booksKey = scopedQueryKey(queryKeys.books.all)
      queryCache.cancelQueries({ key: booksKey, exact: true })
      const nextBooks = books.value.filter(b => b.id !== id)
      books.value = nextBooks
      queryCache.setQueryData(booksKey, nextBooks)

      // The id may already be selected even if the info request hasn't finished.
      if (currentBookId.value === id) {
        currentBookInfo.value = null
        currentBookId.value = null
        hasLoadedBookInfo.value = false
      }

      // Never refetch the just-deleted book as part of the list refresh.
      const deletedBookKey = queryKeys.books(id)
      await queryCache.invalidateQueries({ key: deletedBookKey }, false)
      await nextTick()

      for (const entry of queryCache.getEntries({ key: deletedBookKey, active: false }))
        queryCache.remove(entry)

      void queryCache.invalidateQueries({ key: booksKey, exact: true })
      void queryCache.invalidateQueries({ key: queryKeys.dictionary.all })
      trackEvent('book_deleted')
    },
  })

  async function deleteBook(id: number) {
    if (isDeletingBook.value)
      return

    deletingBookId.value = id
    queryCache.cancelQueries({ key: queryKeys.books(id) })

    try {
      await deleteBookMutation(id)
    }
    finally {
      deletingBookId.value = null
    }
  }

  async function startWholeBookSync(bookId: number, options: BookSyncOptions, notificationOptions?: SyncProgressNotificationOptions): Promise<void> {
    const book = currentBookInfo.value?.id === bookId ? currentBookInfo.value : books.value.find(b => b.id === bookId)

    await runWholeBookSync(book, options, notificationOptions)

    if (book)
      void queryCache.invalidateQueries({ key: queryKeys.books.sentenceCoverage(book.id) })
  }

  // --- Global Loading State ---
  const isLoading = computed(() => {
    const loadingStates = [
      isBooksLoading,
      isPublicBooksLoading,
      isBookInfoLoading,
      isStartingReading,
      isUpdatingInfo,
      isUpdatingCover,
      isUpdatingStats,
      isUploadingBook,
      isCreatingManga,
      isUploadingChapter,
      isDeletingBook,
    ]

    return loadingStates.some(state => state.value)
  })

  return {
    books,
    booksError,
    publicBooks,
    publicLanguages,
    publicError,
    publicTotal,
    publicPage,
    publicLimit,
    publicHasMore,
    isPublicLoading: isPublicBooksLoading,
    currentBookInfo,
    hasLoadedBookInfo,
    bookInfoError,
    isLoading,
    isInitialized,
    isAnalyzingBook,
    isAnalyzingVocab,
    isDeletingBook,

    startWholeBookSync,

    fetchBooks,
    fetchPublicBooks,
    startReadingPublicBook,
    fetchBookInfo,
    updateBookInfo,
    analyzeFullBook,
    analyzeVocabulary,
    updateBookCover,
    updateBookStats,
    uploadBook,
    createCustomManga,
    uploadMangaChapter,
    deleteBook,
  }
})
