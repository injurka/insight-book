import type { Book, PagePayload } from '~/01.shared/types/models'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { i18n } from '~/01.shared/locales/i18n'
import { useToastStore } from '~/01.shared/notifications/toast.store'
import { useAnalysisStore } from '~/03.domain/analysis'
import { useBookStore, useReadingProgress } from '~/03.domain/book'
import { useHighlightsStore } from '~/03.domain/highlight'
import { useReadingStore } from '~/03.domain/reading'
import { useRepos } from '~/03.domain/repositories'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { usePageLoader } from './use-page-loader'

export const useReaderStore = defineStore('reader', () => {
  const repos = useRepos()
  const books = useBookStore()
  const { updateReadingProgress, flushReadingProgress } = useReadingProgress()
  const { trackEvent } = useTracking()

  const reading = useReadingStore()
  const { currentBook, currentPage, currentPageDictionary, currentToc } = storeToRefs(reading)
  const { fetchToc } = reading

  const isPageLoading = ref(false)
  const failedMangaPage = ref<number | null>(null)
  let session = 0
  const isParallelView = computed(() => useGlobalSettingsStore().parallelViewMode === 'split')
  const tocOpen = ref(false)

  const targetPageNum = ref<number | null>(null)
  const loader = usePageLoader()
  const { mangaOcrState, pendingAutoTranslatePageNum, startMangaOcr } = loader

  onScopeDispose(registerSessionCleanup(closeReader))
  onScopeDispose(closeReader)

  const displayPageNum = computed(() => {
    if (currentPage.value?.type === 'manga')
      return currentPage.value.pageNum

    if (targetPageNum.value !== null)
      return targetPageNum.value

    return currentBook.value?.currentPage || 1
  })

  let loadPageSeq = 0

  watch(() => currentBook.value?.id, (id) => {
    if (!id) {
      closeReader()
      useHighlightsStore().clear()
    }
  })

  watch(tocOpen, (isOpen) => {
    if (isOpen)
      trackEvent('toc_opened', { bookId: currentBook.value?.id })
  })

  function closeReader() {
    session++
    loadPageSeq++
    loader.cancelRequests()
    isPageLoading.value = false
    failedMangaPage.value = null
    tocOpen.value = false
    targetPageNum.value = null
    reading.resetPage()
    useAnalysisStore().clearHistory()
  }

  function activateBufferedPage(page: PagePayload) {
    if (!loader.selectBufferedPage(page))
      return

    targetPageNum.value = page.pageNum
    updateReadingProgress(page.bookId, page.pageNum)
  }

  function loadMangaOcr(refresh = false) {
    if (!isPageLoading.value)
      return startMangaOcr(refresh)
  }

  async function fetchAndApplyPageData(bookId: number, pageNum: number, seq: number) {
    const page = await loader.fetchPage(bookId, pageNum)

    if (seq !== loadPageSeq || currentBook.value?.id !== bookId) {
      if (page.localImageUrl)
        URL.revokeObjectURL(page.localImageUrl)

      return
    }

    loader.setImage(page.localImageUrl)
    currentPage.value = page
    updateReadingProgress(bookId, pageNum)

    trackEvent('page_loaded', { bookId, pageNum, type: page.type })

    if (page.type === 'manga') {
      void repos.book.confirmMangaRead(bookId, pageNum).catch(() => {})
      void startMangaOcr()
    }
    else {
      loader.triggerAutoAnalysis()
    }
  }

  function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError'
  }

  function revertFailedPageLoad(prevPageNum: number) {
    const toastStore = useToastStore()

    loader.abortDictionary()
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
    const seq = ++loadPageSeq
    const prevPageNum = targetPageNum.value ?? 1
    const prevDictionary = currentPageDictionary.value

    targetPageNum.value = pageNum
    failedMangaPage.value = null
    mangaOcrState.value = 'idle'

    loader.resetAnalysisState()

    if (currentToc.value.length === 0 || reading.tocBookId !== bookId)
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

  async function openBook(book: Book, requestedPage?: number) {
    if (!books.selectForReading(book))
      return

    trackEvent('book_opened', { bookId: book.id, type: book.type, language: book.language })

    const highlightsStore = useHighlightsStore()
    const analysisStore = useAnalysisStore()

    highlightsStore.clear()
    highlightsStore.fetchHighlights(book.id).catch(console.error)

    loader.cancelRequests()
    reading.resetPage()
    analysisStore.clearHistory()

    const startPage = requestedPage || book.currentPage || 1
    targetPageNum.value = startPage

    if (book.type !== 'manga' || book.totalPages)
      await loadPage(book.id, startPage)
  }

  async function openBookById(id: number, startPage?: number) {
    const opening = ++session
    isPageLoading.value = true

    try {
      const book = await books.resolveReaderBook(id)

      if (opening !== session)
        return

      if (!book)
        throw new Error(i18n.global.t('dictionary.bookNotFoundError'))

      await openBook(book, startPage)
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
    fetchBufferedPage: loader.fetchBufferedPage,
    activateBufferedPage,
    loadPage,
    updateReadingProgress,
    flushReadingProgress,
    openBook,
    openBookById,
  }
})
