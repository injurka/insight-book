import type { Book, PageDictEntry, PagePayload, TocItem } from '~/01.shared/types/models'
import { useQuery } from '@pinia/colada'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { i18n } from '~/00.plugins/i18n'
import { useTracking } from '~/01.shared/composables/use-tracking'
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
  const isParallelView = computed(() => useGlobalSettingsStore().parallelViewMode === 'split')
  const tocOpen = ref(false)

  const targetPageNum = ref<number | null>(null)
  const pendingAutoTranslatePageNum = ref<number | null>(null)

  const unregisterSessionCleanup = registerSessionCleanup(() => {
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
      pageRequestController?.abort()
      pageRequestController = null
      pageDictionaryController?.abort()
      pageDictionaryController = null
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

    if (mode !== 'none' && currentBook.value && currentPage.value)
      void useAnalysisStore().hydratePageLocalTranslations(currentBook.value, currentPage.value)
  })

  watch(() => useGlobalSettingsStore().autoAnalyzePage, (isActive) => {
    const analysisStore = useAnalysisStore()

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

  function triggerAutoAnalysis(settingsStore: ReturnType<typeof useGlobalSettingsStore>, analysisStore: ReturnType<typeof useAnalysisStore>) {
    if (autoAnalysisTimer) {
      clearTimeout(autoAnalysisTimer)
      autoAnalysisTimer = null
    }

    pendingAutoTranslatePageNum.value = null

    if (!settingsStore.autoAnalyzePage || analysisStore.isManualPageAnalysisActive)
      return

    const scheduledBook = currentBook.value
    const scheduledBookId = scheduledBook?.id
    const scheduledPageNum = currentPage.value?.pageNum

    if (shouldMarkPendingAutoTranslate(settingsStore, scheduledBook, scheduledPageNum))
      pendingAutoTranslatePageNum.value = scheduledPageNum

    autoAnalysisTimer = setTimeout(() => {
      autoAnalysisTimer = null
      pendingAutoTranslatePageNum.value = null

      if (
        !settingsStore.autoAnalyzePage
        || analysisStore.isManualPageAnalysisActive
        || currentBook.value?.id !== scheduledBookId
        || currentPage.value?.pageNum !== scheduledPageNum
      ) {
        return
      }

      analysisStore.analyzeWholePage({
        sentences: settingsStore.autoAnalyzeSentences,
        words: settingsStore.autoAnalyzeWords,
        ttsSentences: settingsStore.autoAnalyzeTtsSentences,
        ttsWords: settingsStore.autoAnalyzeTtsWords,
      }, true)
    }, 1000)
  }

  let activeMangaBlobUrl: string | null = null

  function revokeActiveMangaBlobUrl() {
    if (activeMangaBlobUrl) {
      URL.revokeObjectURL(activeMangaBlobUrl)
      activeMangaBlobUrl = null
    }
  }

  async function resolveMangaImage(page: PagePayload, signal?: AbortSignal) {
    if (page.type !== 'manga' || !page.imageUrl)
      return

    const cachedBlob = await repos.book.getLocalImage(Number(page.bookId), Number(page.pageNum))

    if (cachedBlob) {
      revokeActiveMangaBlobUrl()
      activeMangaBlobUrl = URL.createObjectURL(cachedBlob)
      page.localImageUrl = activeMangaBlobUrl

      return
    }

    if (page.imageUrl.startsWith('/api/books/')) {
      try {
        const blob = await repos.book.fetchImageBlob(page.imageUrl, { signal })

        if (signal?.aborted)
          return

        revokeActiveMangaBlobUrl()
        activeMangaBlobUrl = URL.createObjectURL(blob)
        page.localImageUrl = activeMangaBlobUrl
      }
      catch (err) {
        if (!signal?.aborted)
          console.warn('[Reader] Failed to load protected manga image:', err)
      }
    }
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

    const dictionaryPromise = repos.book.getPageDict(bookId, pageNum, dictionaryController.signal)
      .then((newDict) => {
        if (!dictionaryController.signal.aborted)
          Object.assign(currentPageDictionary.value, newDict)
      })
      .catch(() => { })

    const newPage = await repos.book.getPage(
      bookId,
      pageNum,
      undefined,
      { signal: pageController.signal },
    )

    if (!newPage)
      throw new Error('Page not found')

    const page = { ...newPage }
    await resolveMangaImage(page)

    // A slow dictionary request must not keep the page spinner open. It is
    // cancelled when another page starts loading and may fill the dictionary
    // after the page content is already visible.
    void dictionaryPromise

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

    if (seq !== loadPageSeq)
      return

    currentPage.value = page
    updateReadingProgress(bookId, pageNum)

    trackEvent('page_loaded', { bookId, pageNum, type: page?.type })
    triggerAutoAnalysis(settingsStore, analysisStore)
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

  async function loadPage(bookId: number, pageNum: number) {
    const analysisStore = useAnalysisStore()

    const seq = ++loadPageSeq
    const prevPageNum = currentPage.value?.pageNum ?? targetPageNum.value ?? 1
    const prevDictionary = currentPageDictionary.value

    targetPageNum.value = pageNum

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
        revertFailedPageLoad(prevPageNum)
      }

      throw e
    }
    finally {
      if (seq === loadPageSeq)
        isPageLoading.value = false
    }
  }

  onScopeDispose(() => {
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
    const analysisStore = useAnalysisStore()
    const highlightsStore = useHighlightsStore()

    isPageLoading.value = true

    try {
      if (libraryStore.books.length === 0)
        await libraryStore.fetchBooks()

      const book = await resolveReaderBook(id)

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
      await loadPage(book.id, pageToLoad)
    }
    finally {
      isPageLoading.value = false
    }
  }

  return {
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
