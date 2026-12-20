import type { Book, PageDictEntry, PagePayload, TocItem } from '~/01.shared/types/models'
import { useQuery } from '@pinia/colada'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { i18n } from '~/00.plugins/i18n'
import { useTracking } from '~/01.shared/composables/use-tracking'
import { decodeMangaImage } from '~/01.shared/lib/manga-image'
import { queryKeys, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { registerReaderAnalysisContext } from '~/01.shared/store/analysis/analysis-context'
import { useAnalysisStore } from '~/01.shared/store/analysis/analysis.store'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { useToastStore } from '~/01.shared/store/toast.store'
import { useLibraryStore } from '~/05.modules/library'
import { useHighlightsStore } from './highlights.store'

export const useReaderStore = defineStore('reader', () => {
  const repos = useRepos()
  const libraryStore = useLibraryStore()
  const { trackEvent } = useTracking()

  const currentBook = computed(() => libraryStore.currentBookInfo)
  const currentPage = shallowRef<PagePayload | null>(null)

  const currentPageDictionary = shallowRef<Record<string, PageDictEntry>>({})
  const currentToc = shallowRef<TocItem[]>([])

  registerReaderAnalysisContext({
    getCurrentBook: () => currentBook.value,
    getCurrentPage: () => currentPage.value,
    getCurrentPageDictionary: () => currentPageDictionary.value,
  })

  const isPageLoading = ref(false)
  const failedMangaPage = ref<number | null>(null)
  const mangaOcrState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
  let session = 0
  const isParallelView = computed(() => useGlobalSettingsStore().parallelViewMode === 'split')
  const tocOpen = ref(false)

  const targetPageNum = ref<number | null>(null)
  const pendingAutoTranslatePageNum = ref<number | null>(null)

  const unregisterSessionCleanup = registerSessionCleanup(() => {
    closeReader()
    resetProgress()
    currentPage.value = null
    currentPageDictionary.value = {}
    currentToc.value = []
    tocOpen.value = false
    targetPageNum.value = null
    pendingAutoTranslatePageNum.value = null
  })
  onScopeDispose(unregisterSessionCleanup)

  const displayPageNum = computed(() => {
    if (currentPage.value?.type === 'manga')
      return currentPage.value.pageNum

    if (targetPageNum.value !== null)
      return targetPageNum.value

    return currentBook.value?.currentPage || 1
  })

  let lastTocBookId = 0
  let loadPageSeq = 0
  let autoAnalysisTimer: ReturnType<typeof setTimeout> | null = null
  let progressTimer: ReturnType<typeof setTimeout> | null = null
  const progressWrites = new Map<number, Promise<boolean>>()
  let pageRequestController: AbortController | null = null
  let pageDictionaryController: AbortController | null = null

  // Query state refs
  const tocBookId = ref<number | null>(null)

  // 1. TOC Query
  const {
    data: tocQueryData,
    refetch: refetchTocQuery,
  } = useQuery<TocItem[]>({
    key: () => scopedQueryKey(queryKeys.toc(tocBookId.value)),
    query: async () => {
      const id = tocBookId.value

      if (!id)
        return []

      return repos.book.getToc(id)
    },
    enabled: () => tocBookId.value !== null,
  })

  // Watchers to map query results
  watch(tocQueryData, (newData) => {
    currentToc.value = newData || []
  }, { immediate: true })

  watch(() => libraryStore.currentBookInfo, (newBook) => {
    if (!newBook) {
      closeReader()
      currentPage.value = null
      currentPageDictionary.value = {}
      targetPageNum.value = null
      pendingAutoTranslatePageNum.value = null
      const highlightsStore = useHighlightsStore()
      highlightsStore.clear()
      tocBookId.value = null
    }
  })

  watch(() => useGlobalSettingsStore().parallelViewMode, (mode) => {
    trackEvent('parallel_view_toggled', { mode })

    if (mode !== 'none' && currentBook.value && currentPage.value) {
      const analysis = useAnalysisStore()
      void analysis.hydratePageLocalTranslations(currentBook.value, currentPage.value)

      if (currentPage.value.type === 'manga' && mangaOcrState.value === 'ready' && !analysis.isAutoPageAnalysisActive)
        triggerAutoAnalysis(useGlobalSettingsStore(), analysis)
    }
  })

  function updateMangaAnalysis(analysisStore: ReturnType<typeof useAnalysisStore>) {
    if (analysisStore.isAutoPageAnalysisActive)
      analysisStore.cancelPageAnalysis()

    if (mangaOcrState.value === 'ready')
      triggerAutoAnalysis(useGlobalSettingsStore(), analysisStore)
  }

  watch(() => useGlobalSettingsStore().autoAnalyzePage, (isActive) => {
    const analysisStore = useAnalysisStore()

    if (currentPage.value?.type === 'manga') {
      updateMangaAnalysis(analysisStore)

      return
    }

    if (isActive) {
      if (currentPage.value && !analysisStore.isManualPageAnalysisActive && !analysisStore.isAutoPageAnalysisActive) {
        const settingsStore = useGlobalSettingsStore()
        analysisStore.analyzeWholePage({
          sentences: settingsStore.autoAnalyzeSentences,
          words: settingsStore.autoAnalyzeWords,
          ttsSentences: settingsStore.autoAnalyzeTtsSentences,
          ttsWords: settingsStore.autoAnalyzeTtsWords,
        }, true)
      }
    }
    else {
      if (autoAnalysisTimer) {
        clearTimeout(autoAnalysisTimer)
        autoAnalysisTimer = null
      }

      pendingAutoTranslatePageNum.value = null

      if (analysisStore.isAutoPageAnalysisActive)
        analysisStore.cancelPageAnalysis()
    }
  })

  watch(tocOpen, (isOpen) => {
    if (isOpen)
      trackEvent('toc_opened', { bookId: currentBook.value?.id })
  })

  async function fetchToc(bookId: number) {
    tocBookId.value = bookId

    try {
      await refetchTocQuery()
      lastTocBookId = bookId
    }
    catch {
      currentToc.value = []
    }
  }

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
    if (libraryStore.currentBookInfo?.id === bookId)
      libraryStore.currentBookInfo.currentPage = pageNum

    const listBook = libraryStore.books.find(book => book.id === bookId)

    if (listBook)
      listBook.currentPage = pageNum

    const write = repos.book.queueProgress(bookId, pageNum).then(() => true).catch(async () => {
      // If IndexedDB is unavailable, still attempt an online save.
      if (progressWrites.get(bookId) === write) {
        try {
          await libraryStore.updateBookInfo(bookId, { currentPage: pageNum })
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

  function shouldMarkPendingAutoTranslate(settingsStore: ReturnType<typeof useGlobalSettingsStore>, book: Book | null, pageNum: number | undefined): pageNum is number {
    return settingsStore.autoAnalyzeSentences
      && !!book
      && book.language !== settingsStore.appLanguage
      && pageNum != null
      && !useNetworkStore().effectiveOffline
  }

  function analyzePage(settingsStore: ReturnType<typeof useGlobalSettingsStore>, analysisStore: ReturnType<typeof useAnalysisStore>, parallel: boolean) {
    const auto = settingsStore.autoAnalyzePage
    void analysisStore.analyzeWholePage({
      sentences: parallel || (auto && settingsStore.autoAnalyzeSentences),
      words: auto && settingsStore.autoAnalyzeWords,
      ttsSentences: auto && settingsStore.autoAnalyzeTtsSentences,
      ttsWords: auto && settingsStore.autoAnalyzeTtsWords,
    }, true)
  }

  function triggerAutoAnalysis(settingsStore: ReturnType<typeof useGlobalSettingsStore>, analysisStore: ReturnType<typeof useAnalysisStore>) {
    if (autoAnalysisTimer) {
      clearTimeout(autoAnalysisTimer)
      autoAnalysisTimer = null
    }

    pendingAutoTranslatePageNum.value = null

    const parallelManga = () => currentPage.value?.type === 'manga'
      && currentBook.value?.language !== settingsStore.appLanguage
      && settingsStore.parallelViewMode !== 'none'

    if ((!settingsStore.autoAnalyzePage && !parallelManga()) || analysisStore.isManualPageAnalysisActive)
      return

    const scheduledBook = currentBook.value
    const scheduledBookId = scheduledBook?.id
    const scheduledPageNum = currentPage.value?.pageNum
    const isStale = () => currentBook.value?.id !== scheduledBookId || currentPage.value?.pageNum !== scheduledPageNum

    if (shouldMarkPendingAutoTranslate(settingsStore, scheduledBook, scheduledPageNum))
      pendingAutoTranslatePageNum.value = scheduledPageNum

    autoAnalysisTimer = setTimeout(() => {
      autoAnalysisTimer = null
      pendingAutoTranslatePageNum.value = null

      if (
        (!settingsStore.autoAnalyzePage && !parallelManga())
        || analysisStore.isManualPageAnalysisActive
        || (currentPage.value?.type === 'manga' && useNetworkStore().effectiveOffline)
        || isStale()
      ) {
        return
      }

      analyzePage(settingsStore, analysisStore, parallelManga())
    }, parallelManga() ? 0 : 1000)
  }

  let activeMangaBlobUrl: string | null = null

  function revokeActiveMangaBlobUrl() {
    if (activeMangaBlobUrl) {
      URL.revokeObjectURL(activeMangaBlobUrl)
      activeMangaBlobUrl = null
    }
  }

  async function resolveMangaImage(page: PagePayload, signal: AbortSignal) {
    if (!page.imageUrl)
      throw new Error('Missing manga image')

    const { bookId, pageNum } = page
    const cached = await repos.book.getLocalImage(bookId, pageNum).catch(() => null)

    if (cached) {
      try {
        return await decodeMangaImage(cached, signal)
      }
      catch {
        signal.throwIfAborted()
        await repos.book.discardImage(bookId, pageNum).catch(() => {})
      }
    }

    signal.throwIfAborted()

    if (useNetworkStore().effectiveOffline)
      throw new Error('Image is not available offline')

    const blob = await repos.book.fetchImageBlob(page.imageUrl, { signal })
    const url = await decodeMangaImage(blob, signal)
    void repos.book.saveLocalImage(bookId, pageNum, blob).catch(() => {})

    return url
  }

  function closeReader() {
    session++
    loadPageSeq++
    pageRequestController?.abort()
    pageRequestController = null
    pageDictionaryController?.abort()
    pageDictionaryController = null

    if (autoAnalysisTimer)
      clearTimeout(autoAnalysisTimer)

    isPageLoading.value = false
    failedMangaPage.value = null
    mangaOcrState.value = 'idle'
    tocOpen.value = false

    if (currentPage.value?.type === 'manga') {
      currentPage.value = null
      resetAnalysisState(useAnalysisStore())
    }

    revokeActiveMangaBlobUrl()
  }

  function loadDictionary(bookId: number, pageNum: number, signal: AbortSignal) {
    void repos.book.getPageDict(bookId, pageNum, signal)
      .then((dict) => {
        if (!signal.aborted)
          Object.assign(currentPageDictionary.value, dict)
      })
      .catch(() => {})
  }

  function loadMangaOcr(refresh = false) {
    if (!isPageLoading.value)
      return startMangaOcr(refresh)
  }

  function startMangaOcr(refresh = false) {
    const page = currentPage.value
    const book = currentBook.value
    const signal = pageRequestController?.signal

    if (!book || page?.type !== 'manga' || page.bookId !== book.id || !signal || signal.aborted || mangaOcrState.value === 'loading')
      return

    return recognizePage(
      book,
      page,
      signal,
      refresh,
    )
  }

  async function recognizePage(
    book: Book,
    page: PagePayload,
    signal: AbortSignal,
    refresh: boolean,
  ) {
    mangaOcrState.value = 'loading'

    try {
      const result = !refresh && page.ocrVersion && page.ocrBlocks ? page : await repos.book.getMangaOcr(page, signal, refresh)

      if (signal.aborted || currentPage.value !== page)
        return

      if (refresh)
        currentPageDictionary.value = {}

      currentPage.value = { ...result, localImageUrl: page.localImageUrl }
      mangaOcrState.value = 'ready'
      void prepareMangaAnalysis(book, result, signal).catch(console.warn)
    }
    catch {
      if (!signal.aborted)
        mangaOcrState.value = 'error'
    }
  }

  async function prepareMangaAnalysis(book: Book, page: PagePayload, signal: AbortSignal) {
    if (!page.ocrBlocks?.length)
      return

    loadDictionary(page.bookId, page.pageNum, signal)
    const analysis = useAnalysisStore()
    const settings = useGlobalSettingsStore()

    if (settings.parallelViewMode !== 'none')
      await analysis.hydratePageLocalTranslations(book, page, signal)

    if (signal.aborted || useNetworkStore().effectiveOffline)
      return

    void analysis.prewarmPageAnalysis(book, page)
    triggerAutoAnalysis(settings, analysis)
  }

  function resetAnalysisState(analysisStore: ReturnType<typeof useAnalysisStore>) {
    if (autoAnalysisTimer) {
      clearTimeout(autoAnalysisTimer)
      autoAnalysisTimer = null
    }

    pendingAutoTranslatePageNum.value = null
    analysisStore.cancelPageAnalysis()
    analysisStore.closePopover()
    analysisStore.closeSelectionTooltip()

    if (analysisStore.grammarPopover)
      analysisStore.closeGrammarPopover()

    analysisStore.sidebarOpen = false
  }

  async function fetchPage(bookId: number, pageNum: number): Promise<PagePayload> {
    const analysisStore = useAnalysisStore()

    pageRequestController?.abort()
    const pageController = new AbortController()
    pageRequestController = pageController

    pageDictionaryController?.abort()
    const dictionaryController = new AbortController()
    pageDictionaryController = dictionaryController

    if (currentBook.value?.type !== 'manga')
      loadDictionary(bookId, pageNum, dictionaryController.signal)

    const newPage = await repos.book.getPage(
      bookId,
      pageNum,
      undefined,
      { signal: pageController.signal },
    )

    if (!newPage)
      throw new Error('Page not found')

    const page = { ...newPage }
    pageController.signal.throwIfAborted()

    if (page.type === 'manga') {
      page.localImageUrl = await resolveMangaImage(page, pageController.signal)

      return page
    }

    if (currentBook.value) {
      if (useGlobalSettingsStore().parallelViewMode !== 'none')
        await analysisStore.hydratePageLocalTranslations(currentBook.value, page, pageController.signal)

      void analysisStore.prewarmPageAnalysis(currentBook.value, page)
    }

    return page
  }

  async function fetchAndApplyPageData(bookId: number, pageNum: number, seq: number) {
    const analysisStore = useAnalysisStore()
    const settingsStore = useGlobalSettingsStore()

    const page = await fetchPage(bookId, pageNum)

    if (seq !== loadPageSeq || currentBook.value?.id !== bookId) {
      if (page.localImageUrl)
        URL.revokeObjectURL(page.localImageUrl)

      return
    }

    revokeActiveMangaBlobUrl()
    activeMangaBlobUrl = page.localImageUrl ?? null
    currentPage.value = page
    updateReadingProgress(bookId, pageNum)

    trackEvent('page_loaded', { bookId, pageNum, type: page.type })

    if (page.type === 'manga') {
      void repos.book.confirmMangaRead(bookId, pageNum).catch(() => {})
      void startMangaOcr()
    }
    else {
      triggerAutoAnalysis(settingsStore, analysisStore)
    }
  }

  function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError'
  }

  function revertFailedPageLoad(prevPageNum: number) {
    const toastStore = useToastStore()

    pageDictionaryController?.abort()
    pageDictionaryController = null
    targetPageNum.value = prevPageNum
    toastStore.error(i18n.global.t('dictionary.pageOfflineError'))
  }

  function handlePageFailure(pageNum: number, prevPageNum: number) {
    if (currentBook.value?.type === 'manga') {
      failedMangaPage.value = pageNum
      targetPageNum.value = currentPage.value?.pageNum ?? currentBook.value.currentPage ?? 1

      if (currentPage.value)
        void startMangaOcr()
    }
    else {
      revertFailedPageLoad(prevPageNum)
    }
  }

  async function loadPage(bookId: number, pageNum: number) {
    const analysisStore = useAnalysisStore()

    const seq = ++loadPageSeq
    const prevPageNum = targetPageNum.value ?? 1
    const prevDictionary = currentPageDictionary.value

    targetPageNum.value = pageNum
    failedMangaPage.value = null
    mangaOcrState.value = 'idle'

    resetAnalysisState(analysisStore)

    if (currentToc.value.length === 0 || lastTocBookId !== bookId)
      fetchToc(bookId).catch(() => { })

    currentPageDictionary.value = {}
    isPageLoading.value = true

    try {
      await fetchAndApplyPageData(bookId, pageNum, seq)
    }
    catch (e) {
      if (isAbortError(e))
        return

      if (seq === loadPageSeq) {
        currentPageDictionary.value = prevDictionary

        handlePageFailure(pageNum, prevPageNum)
      }

      throw e
    }
    finally {
      if (seq === loadPageSeq)
        isPageLoading.value = false
    }
  }

  onScopeDispose(() => {
    closeReader()

    if (autoAnalysisTimer)
      clearTimeout(autoAnalysisTimer)

    pendingAutoTranslatePageNum.value = null

    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', flushReadingProgress)
    resetProgress()

    pageRequestController?.abort()
    pageDictionaryController?.abort()
  })

  async function openBook(book: Book) {
    trackEvent('book_opened', { bookId: book.id, type: book.type, language: book.language })

    const highlightsStore = useHighlightsStore()
    const analysisStore = useAnalysisStore()

    highlightsStore.clear()
    highlightsStore.fetchHighlights(book.id).catch(console.error)

    libraryStore.currentBookInfo = book
    currentPage.value = null
    currentPageDictionary.value = {}
    analysisStore.analysisHistory = []

    const startPage = book.currentPage || 1
    targetPageNum.value = startPage

    if (book.type !== 'manga' || book.totalPages)
      await loadPage(book.id, startPage)
  }

  async function resolveReaderBook(id: number) {
    const saved = libraryStore.books.find(book => book.id === id)

    if (saved)
      return saved

    const info = await repos.book.getInfo(id)

    if (!info?.isPublic || info.currentPage !== null)
      return info

    await libraryStore.startReadingPublicBook(id)

    return libraryStore.books.find(book => book.id === id) ?? { ...info, currentPage: 1 }
  }

  async function openBookById(id: number, startPage?: number) {
    const opening = ++session
    const analysisStore = useAnalysisStore()
    const highlightsStore = useHighlightsStore()

    isPageLoading.value = true

    try {
      if (libraryStore.books.length === 0)
        await libraryStore.fetchBooks()

      if (opening !== session)
        return

      const book = await resolveReaderBook(id)

      if (opening !== session)
        return

      if (!book)
        throw new Error(i18n.global.t('dictionary.bookNotFoundError'))

      trackEvent('book_opened', { bookId: book.id, type: book.type, language: book.language })

      highlightsStore.clear()
      highlightsStore.fetchHighlights(book.id).catch(console.error)

      libraryStore.currentBookInfo = book
      revokeActiveMangaBlobUrl()
      currentPage.value = null
      currentPageDictionary.value = {}

      analysisStore.analysisHistory = []
      const pageToLoad = startPage || book.currentPage || 1
      targetPageNum.value = pageToLoad

      if (book.type !== 'manga' || book.totalPages)
        await loadPage(book.id, pageToLoad)
    }
    finally {
      if (opening === session)
        isPageLoading.value = false
    }
  }

  return {
    closeReader,
    failedMangaPage,
    mangaOcrState,
    loadMangaOcr,
    currentBook,
    currentPage,
    currentPageDictionary,
    currentToc,
    isPageLoading,
    isParallelView,
    tocOpen,
    targetPageNum,
    pendingAutoTranslatePageNum,
    displayPageNum,
    fetchToc,
    fetchPage,
    loadPage,
    updateReadingProgress,
    flushReadingProgress,
    openBook,
    openBookById,
  }
})
