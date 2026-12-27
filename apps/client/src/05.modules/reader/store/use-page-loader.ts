import type { Book, PagePayload } from '~/01.shared/types/models'
import { useAnalysisStore } from '~/03.domain/analysis'
import { useNetworkStore } from '~/03.domain/network'
import { useReadingStore } from '~/03.domain/reading'
import { useRepos } from '~/03.domain/repositories'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { useReaderAnalysis } from './use-reader-analysis'
import { useReaderManga } from './use-reader-manga'

export function usePageLoader() {
  const repos = useRepos()
  const { currentBook, currentPage, currentPageDictionary } = storeToRefs(useReadingStore())
  const analysisStore = useAnalysisStore()
  const { mangaOcrState, recognizePage, setImage, resolveMangaImage } = useReaderManga()
  const { triggerAutoAnalysis, resetAnalysisState, pendingAutoTranslatePageNum } = useReaderAnalysis(mangaOcrState)
  let pageRequestController: AbortController | null = null
  let pageDictionaryController: AbortController | null = null
  let bufferController = new AbortController()

  function abortDictionary() {
    pageDictionaryController?.abort()
    pageDictionaryController = null
  }

  function cancelRequests() {
    abortDictionary()
    pageRequestController?.abort()
    pageRequestController = null
    bufferController.abort()
    bufferController = new AbortController()
    setImage()
    resetAnalysisState()
    mangaOcrState.value = 'idle'
  }

  function loadDictionary(bookId: number, pageNum: number) {
    abortDictionary()
    pageDictionaryController = new AbortController()
    const { signal } = pageDictionaryController
    void repos.book.getPageDict(bookId, pageNum, signal)
      .then((dict) => {
        if (!signal.aborted)
          currentPageDictionary.value = { ...dict, ...currentPageDictionary.value }
      })
      .catch(() => {})
  }

  async function startMangaOcr(refresh = false) {
    const signal = pageRequestController?.signal

    if (!signal)
      return

    const result = await recognizePage(signal, refresh)

    if (result?.page.ocrBlocks?.length && !signal.aborted)
      await prepareMangaAnalysis(result.book, result.page, signal)
  }

  async function prepareMangaAnalysis(book: Book, page: PagePayload, signal: AbortSignal) {
    loadDictionary(page.bookId, page.pageNum)

    if (useGlobalSettingsStore().parallelViewMode !== 'none')
      await analysisStore.hydratePageLocalTranslations(book, page, signal)

    if (signal.aborted || useNetworkStore().effectiveOffline)
      return

    void analysisStore.prewarmPageAnalysis(book, page)
    triggerAutoAnalysis()
  }

  function selectBufferedPage(page: PagePayload) {
    if (currentBook.value?.id !== page.bookId || page.type === 'manga')
      return false

    currentPageDictionary.value = {}
    currentPage.value = page
    loadDictionary(page.bookId, page.pageNum)
    void analysisStore.prewarmPageAnalysis(currentBook.value, page)
    triggerAutoAnalysis()

    return true
  }

  // Prefetching neighbours must neither cancel the visible page nor overwrite its dictionary.
  async function fetchBufferedPage(bookId: number, pageNum: number) {
    const { signal } = bufferController

    return requestPage(
      bookId,
      pageNum,
      signal,
      true,
    )
  }

  function fetchPage(bookId: number, pageNum: number) {
    pageRequestController?.abort()
    pageRequestController = new AbortController()
    abortDictionary()

    if (currentBook.value?.type !== 'manga')
      loadDictionary(bookId, pageNum)

    return requestPage(
      bookId,
      pageNum,
      pageRequestController.signal,
      false,
    )
  }

  async function requestPage(
    bookId: number,
    pageNum: number,
    signal: AbortSignal,
    buffered: boolean,
  ) {
    const newPage = await repos.book.getPage(
      bookId,
      pageNum,
      undefined,
      { signal },
    )

    if (!newPage)
      throw new Error('Page not found')

    const page = { ...newPage }
    signal.throwIfAborted()

    if (page.type === 'manga' && !buffered) {
      page.localImageUrl = await resolveMangaImage(page, signal)

      return page
    }

    if (currentBook.value) {
      if (useGlobalSettingsStore().parallelViewMode !== 'none')
        await analysisStore.hydratePageLocalTranslations(currentBook.value, page, signal)

      signal.throwIfAborted()

      if (!buffered)
        void analysisStore.prewarmPageAnalysis(currentBook.value, page)
    }

    return page
  }

  return {
    mangaOcrState,
    pendingAutoTranslatePageNum,
    startMangaOcr,
    setImage,
    resetAnalysisState,
    triggerAutoAnalysis,
    cancelRequests,
    abortDictionary,
    fetchPage,
    fetchBufferedPage,
    selectBufferedPage,
  }
}
