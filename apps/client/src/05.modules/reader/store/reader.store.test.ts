import type { PagePayload } from '~/01.shared/types/models'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { useReaderStore } from './reader.store'

const mocks = vi.hoisted(() => {
  const bookRepo = {
    updateInfo: vi.fn(),
    queueProgress: vi.fn().mockResolvedValue(undefined),
    flushProgress: vi.fn().mockResolvedValue(undefined),
    getPage: vi.fn(),
    getPageDict: vi.fn(),
    getToc: vi.fn(),
    getLocalImage: vi.fn(),
  }

  const bookStore = {
    currentBookInfo: null as { id: number, currentPage: number, language?: string } | null,
    books: [] as Array<{ id: number }>,
    patchBook(id: number, patch: { currentPage: number }) {
      if (this.currentBookInfo?.id === id)
        this.currentBookInfo = { ...this.currentBookInfo, ...patch }
    },
    fetchBooks: vi.fn(),
  }

  const analysisStore = {
    cancelPageAnalysis: vi.fn(),
    closePopover: vi.fn(),
    closeSentenceAnalysis() {
      this.sidebarOpen = false
    },
    clearHistory: vi.fn(),
    closeSelectionTooltip: vi.fn(),
    analyzeWholePage: vi.fn(),
    hydratePageLocalTranslations: vi.fn().mockResolvedValue(undefined),
    prewarmPageAnalysis: vi.fn(),
    isManualPageAnalysisActive: false,
    isAutoPageAnalysisActive: false,
    sidebarOpen: true,
    analysisHistory: [] as unknown[],
  }

  const toastStore = {
    error: vi.fn(),
  }

  const highlightsStore = {
    clear: vi.fn(),
    fetchHighlights: vi.fn().mockResolvedValue(undefined),
  }

  const trackEvent = vi.fn()

  return {
    bookRepo,
    bookStore,
    analysisStore,
    toastStore,
    highlightsStore,
    trackEvent,
  }
})

vi.mock('~/03.domain/repositories', () => ({
  useRepos: () => ({
    book: mocks.bookRepo,
  }),
}))

vi.mock('~/03.domain/book/model/book.store', () => ({
  useBookStore: () => reactive(mocks.bookStore),
}))

vi.mock('~/03.domain/analysis', () => ({
  useAnalysisStore: () => mocks.analysisStore,
}))

vi.mock('~/01.shared/notifications/toast.store', () => ({
  useToastStore: () => mocks.toastStore,
}))

vi.mock('~/03.domain/highlight', () => ({
  useHighlightsStore: () => mocks.highlightsStore,
}))

vi.mock('~/00.infrastructure/telemetry/use-tracking', () => ({
  useTracking: () => ({
    trackEvent: mocks.trackEvent,
    identifyUser: vi.fn(),
    trackPageview: vi.fn(),
  }),
}))

vi.mock('~/01.shared/locales/i18n', () => ({
  i18n: {
    global: {
      t: (key: string) => key,
    },
  },
}))

vi.mock('@pinia/colada', () => ({
  useQuery: () => ({
    data: ref([]),
    error: ref(null),
    isLoading: ref(false),
    refetch: vi.fn().mockResolvedValue(undefined),
  }),
}))

function makePage(overrides: Partial<PagePayload> = {}): PagePayload {
  return {
    bookId: 1,
    pageNum: 3,
    type: 'text',
    content: 'Page content',
    ...overrides,
  } as PagePayload
}

describe('readerStore - loadPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    localStorage.clear()

    mocks.bookStore.currentBookInfo = { id: 1, currentPage: 1, language: 'zh' }
    mocks.bookStore.books = []
    mocks.analysisStore.isManualPageAnalysisActive = false
    mocks.analysisStore.isAutoPageAnalysisActive = false
    mocks.analysisStore.sidebarOpen = true
    mocks.analysisStore.analysisHistory = []
    mocks.analysisStore.hydratePageLocalTranslations.mockResolvedValue(undefined)
    mocks.highlightsStore.fetchHighlights.mockResolvedValue(undefined)

    mocks.bookRepo.getPage.mockResolvedValue(makePage())
    mocks.bookRepo.getPageDict.mockResolvedValue({ word: { translation: 'слово' } })
    mocks.bookRepo.getToc.mockResolvedValue([])
    mocks.bookRepo.getLocalImage.mockResolvedValue(null)
  })

  afterEach(() => {
    useReaderStore().$dispose()
    useGlobalSettingsStore().$dispose()
  })

  it('sets isPageLoading to true while loading and false after completion', async () => {
    let resolvePage!: (page: PagePayload) => void
    mocks.bookRepo.getPage.mockReturnValue(new Promise<PagePayload>((resolve) => {
      resolvePage = resolve
    }))

    const store = useReaderStore()
    const loadPromise = store.loadPage(1, 3)

    expect(store.isPageLoading).toBe(true)

    resolvePage(makePage())
    await loadPromise

    expect(store.isPageLoading).toBe(false)
  })

  it('stores the loaded page and page dictionary in state', async () => {
    const store = useReaderStore()
    await store.loadPage(1, 3)

    expect(mocks.bookRepo.getPage).toHaveBeenCalledWith(
      1,
      3,
      undefined,
      { signal: expect.any(AbortSignal) },
    )
    expect(mocks.bookRepo.getPageDict).toHaveBeenCalledWith(1, 3, expect.any(AbortSignal))
    expect(store.currentPage).toMatchObject({ bookId: 1, pageNum: 3, content: 'Page content' })
    expect(store.currentPageDictionary).toEqual({ word: { translation: 'слово' } })
  })

  it('aborts the previous in-flight page request when navigating to another page', async () => {
    let firstSignal: AbortSignal | undefined
    mocks.bookRepo.getPage
      .mockImplementationOnce((
        _bookId: number,
        _pageNum: number,
        _isSync?: boolean,
        options?: { signal?: AbortSignal },
      ) => {
        firstSignal = options?.signal

        return new Promise<PagePayload>((_resolve, reject) => {
          firstSignal?.addEventListener('abort', () => {
            reject(new DOMException('The request was aborted', 'AbortError'))
          }, { once: true })
        })
      })
      .mockResolvedValueOnce(makePage({ pageNum: 4 }))

    const store = useReaderStore()
    const firstLoad = store.loadPage(1, 3)
    const secondLoad = store.loadPage(1, 4)

    await Promise.all([firstLoad, secondLoad])

    expect(firstSignal?.aborted).toBe(true)
    expect(store.currentPage?.pageNum).toBe(4)
    expect(store.isPageLoading).toBe(false)
    expect(mocks.toastStore.error).not.toHaveBeenCalled()
  })

  it('prefetches both neighbours without replacing the active dictionary or cancelling navigation', async () => {
    const store = useReaderStore()
    let finish!: (page: PagePayload) => void
    mocks.bookRepo.getPage.mockImplementationOnce(() => new Promise<PagePayload>((resolve) => {
      finish = resolve
    })).mockImplementation(async (_id: number, pageNum: number) => makePage({ pageNum }))

    const active = store.loadPage(1, 3)
    const [prev, next] = await Promise.all([store.fetchBufferedPage(1, 2), store.fetchBufferedPage(1, 4)])
    finish(makePage())
    await active

    expect(prev.pageNum).toBe(2)
    expect(store.currentPage?.pageNum).toBe(3)
    expect(mocks.bookRepo.getPageDict).toHaveBeenCalledTimes(1)
    expect(store.currentPageDictionary.word?.translation).toBe('слово')
    expect(mocks.bookRepo.queueProgress).toHaveBeenCalledTimes(1)

    mocks.bookRepo.getPageDict.mockResolvedValueOnce({ next: { translation: 'следующий' } })
    store.activateBufferedPage(next)
    await Promise.resolve()
    expect(store.currentPage?.pageNum).toBe(4)
    expect(store.currentPageDictionary).toEqual({ next: { translation: 'следующий' } })
    expect(mocks.bookStore.currentBookInfo?.currentPage).toBe(4)
  })

  it('drops buffered requests and the visible page when leaving the reader', async () => {
    const store = useReaderStore()
    await store.loadPage(1, 3)
    const buffered = store.fetchBufferedPage(1, 4)
    store.closeReader()
    await expect(buffered).rejects.toMatchObject({ name: 'AbortError' })
    expect(store.currentPage).toBeNull()
    expect(store.currentPageDictionary).toEqual({})
  })

  it('updates reading progress and tracks the page_loaded event', async () => {
    const store = useReaderStore()
    await store.loadPage(1, 3)

    expect(mocks.bookStore.currentBookInfo?.currentPage).toBe(3)
    expect(mocks.trackEvent).toHaveBeenCalledWith('page_loaded', { bookId: 1, pageNum: 3, type: 'text' })
  })

  it('persists each book immediately but debounces network sync across rapid switches', async () => {
    vi.useFakeTimers()

    try {
      const store = useReaderStore()
      store.updateReadingProgress(1, 34)
      await vi.advanceTimersByTimeAsync(900)
      store.updateReadingProgress(2, 7)
      expect(mocks.bookRepo.queueProgress.mock.calls).toEqual([[1, 34], [2, 7]])
      expect(mocks.bookRepo.flushProgress).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1500)
      expect(mocks.bookRepo.flushProgress).toHaveBeenCalledTimes(1)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('only falls back to HTTP for the latest failed local write', async () => {
    const store = useReaderStore()
    const first = Promise.withResolvers<void>()
    mocks.bookRepo.queueProgress.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error('quota'))
    store.updateReadingProgress(1, 18)
    store.updateReadingProgress(1, 3)
    first.reject(new Error('quota'))
    await store.flushReadingProgress()
    expect(mocks.bookRepo.updateInfo).toHaveBeenCalledExactlyOnceWith(1, { currentPage: 3 })
    expect(mocks.bookRepo.flushProgress).not.toHaveBeenCalled()
  })

  it('flushes on pagehide before the debounce expires', async () => {
    useReaderStore().updateReadingProgress(1, 2)
    window.dispatchEvent(new Event('pagehide'))
    await vi.waitFor(() => expect(mocks.bookRepo.flushProgress).toHaveBeenCalledTimes(1))
  })

  it('does not keep page loading while the dictionary request is slow', async () => {
    let resolveDictionary!: (dictionary: Record<string, { translation: string }>) => void
    mocks.bookRepo.getPageDict.mockReturnValue(new Promise((resolve) => {
      resolveDictionary = resolve
    }))

    const store = useReaderStore()
    await store.loadPage(1, 3)

    expect(store.currentPage).not.toBeNull()
    expect(store.isPageLoading).toBe(false)

    resolveDictionary({ word: { translation: 'слово' } })
    await vi.waitFor(() => expect(store.currentPageDictionary).toEqual({ word: { translation: 'слово' } }))
  })

  it('resets previous analysis state before loading', async () => {
    const store = useReaderStore()
    await store.loadPage(1, 3)

    expect(mocks.analysisStore.cancelPageAnalysis).toHaveBeenCalled()
    expect(mocks.analysisStore.closePopover).toHaveBeenCalled()
    expect(mocks.analysisStore.closeSelectionTooltip).toHaveBeenCalled()
    expect(mocks.analysisStore.sidebarOpen).toBe(false)
  })

  it('survives getPageDict failures by falling back to an empty dictionary', async () => {
    mocks.bookRepo.getPageDict.mockRejectedValue(new Error('dict offline'))

    const store = useReaderStore()
    await store.loadPage(1, 3)

    expect(store.currentPage).not.toBeNull()
    expect(store.currentPageDictionary).toEqual({})
    expect(mocks.toastStore.error).not.toHaveBeenCalled()
  })

  it('starts background auto analysis after 1s when autoAnalyzePage is enabled', async () => {
    vi.useFakeTimers()

    try {
      const settingsStore = useGlobalSettingsStore()
      settingsStore.autoAnalyzePage = true
      settingsStore.autoAnalyzeSentences = true
      settingsStore.autoAnalyzeWords = false
      settingsStore.autoAnalyzeTtsSentences = true
      settingsStore.autoAnalyzeTtsWords = false

      const store = useReaderStore()
      await store.loadPage(1, 3)

      // Enabling autoAnalyzePage also triggers the store watcher
      // (in previous stores too, since useLocalStorage syncs the refs),
      // so we isolate the loadPage-driven setTimeout window here.
      mocks.analysisStore.analyzeWholePage.mockClear()

      await vi.advanceTimersByTimeAsync(1000)

      expect(mocks.analysisStore.analyzeWholePage).toHaveBeenCalledTimes(1)
      expect(mocks.analysisStore.analyzeWholePage).toHaveBeenCalledWith({
        sentences: true,
        words: false,
        ttsSentences: true,
        ttsWords: false,
      }, true)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('cancels delayed auto analysis when another page is loaded', async () => {
    vi.useFakeTimers()

    try {
      const settingsStore = useGlobalSettingsStore()
      settingsStore.autoAnalyzePage = true

      mocks.bookRepo.getPage.mockImplementation(async (_bookId: number, pageNum: number) => makePage({ pageNum }))

      const store = useReaderStore()
      await store.loadPage(1, 2)
      await store.loadPage(1, 3)

      mocks.analysisStore.analyzeWholePage.mockClear()
      await vi.advanceTimersByTimeAsync(1000)

      expect(mocks.analysisStore.analyzeWholePage).toHaveBeenCalledTimes(1)
      expect(store.currentPage?.pageNum).toBe(3)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('does not start auto analysis when autoAnalyzePage is disabled', async () => {
    vi.useFakeTimers()

    try {
      const settingsStore = useGlobalSettingsStore()
      settingsStore.autoAnalyzePage = false

      const store = useReaderStore()
      await store.loadPage(1, 3)

      mocks.analysisStore.analyzeWholePage.mockClear()

      await vi.advanceTimersByTimeAsync(2000)

      expect(mocks.analysisStore.analyzeWholePage).not.toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('does not start auto analysis while a manual page analysis is active', async () => {
    vi.useFakeTimers()

    try {
      const settingsStore = useGlobalSettingsStore()
      settingsStore.autoAnalyzePage = true
      mocks.analysisStore.isManualPageAnalysisActive = true

      const store = useReaderStore()
      await store.loadPage(1, 3)

      mocks.analysisStore.analyzeWholePage.mockClear()

      await vi.advanceTimersByTimeAsync(2000)

      expect(mocks.analysisStore.analyzeWholePage).not.toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('shows a toast, restores previous progress and rethrows when the page is missing', async () => {
    mocks.bookRepo.getPage.mockResolvedValue(null)

    const store = useReaderStore()

    await expect(store.loadPage(1, 5)).rejects.toThrow('Page not found')

    expect(store.isPageLoading).toBe(false)
    expect(store.currentPage).toBeNull()
    expect(mocks.toastStore.error).toHaveBeenCalledWith('dictionary.pageOfflineError')
    expect(mocks.bookStore.currentBookInfo?.currentPage).toBe(1)
    expect(mocks.analysisStore.analyzeWholePage).not.toHaveBeenCalled()
  })

  it('keeps the previous page visible when navigation to an uncached page fails', async () => {
    const store = useReaderStore()
    await store.loadPage(1, 1)
    const previousPage = store.currentPage
    expect(previousPage).not.toBeNull()
    mocks.bookRepo.getPage.mockResolvedValueOnce(null)

    await expect(store.loadPage(1, 2)).rejects.toThrow('Page not found')

    expect(store.currentPage).toEqual(previousPage)
    expect(mocks.bookStore.currentBookInfo?.currentPage).toBe(1)
  })

  it('awaits local translation hydration before finishing page load when parallel view is enabled', async () => {
    const settingsStore = useGlobalSettingsStore()
    settingsStore.parallelViewMode = 'interleaved'

    let resolveHydration!: () => void
    mocks.analysisStore.hydratePageLocalTranslations.mockReturnValueOnce(new Promise<void>((resolve) => {
      resolveHydration = resolve
    }))

    const store = useReaderStore()
    const beforeNavigation = mocks.bookStore.currentBookInfo
    const loadPromise = store.loadPage(1, 3)

    await vi.waitFor(() => expect(mocks.analysisStore.hydratePageLocalTranslations).toHaveBeenCalledTimes(1))
    expect(store.isPageLoading).toBe(true)
    expect(store.currentPage).toBeNull()

    resolveHydration()
    await loadPromise

    expect(store.isPageLoading).toBe(false)
    expect(store.currentPage?.pageNum).toBe(3)
    expect(mocks.analysisStore.hydratePageLocalTranslations).toHaveBeenCalledWith(beforeNavigation, expect.objectContaining({ bookId: 1, pageNum: 3 }), expect.any(AbortSignal))
  })

  it('skips local translation hydration on load when parallel view is off and hydrates when toggled on', async () => {
    const settingsStore = useGlobalSettingsStore()
    settingsStore.parallelViewMode = 'none'

    const store = useReaderStore()
    await store.loadPage(1, 3)

    expect(mocks.analysisStore.hydratePageLocalTranslations).not.toHaveBeenCalled()

    settingsStore.parallelViewMode = 'split'
    await vi.waitFor(() => expect(mocks.analysisStore.hydratePageLocalTranslations).toHaveBeenCalledTimes(1))
    expect(mocks.analysisStore.hydratePageLocalTranslations).toHaveBeenCalledWith(mocks.bookStore.currentBookInfo, expect.objectContaining({ bookId: 1, pageNum: 3 }))
  })

  it('tracks pendingAutoTranslatePageNum during the auto-analysis debounce window', async () => {
    vi.useFakeTimers()

    try {
      const settingsStore = useGlobalSettingsStore()
      settingsStore.appLanguage = 'ru'
      settingsStore.autoAnalyzePage = true
      settingsStore.autoAnalyzeSentences = true

      const store = useReaderStore()
      await store.loadPage(1, 3)

      expect(store.pendingAutoTranslatePageNum).toBe(3)

      await vi.advanceTimersByTimeAsync(1000)

      expect(store.pendingAutoTranslatePageNum).toBeNull()
    }
    finally {
      vi.useRealTimers()
    }
  })
})
