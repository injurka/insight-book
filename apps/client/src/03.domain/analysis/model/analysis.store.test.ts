import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAnalysisStore } from './analysis.store'

const mocks = vi.hoisted(() => ({
  analysisRepo: {
    getLocalAnalysis: vi.fn(),
    getLocalAnalyses: vi.fn(),
    checkCache: vi.fn(),
    analyzeBatch: vi.fn(),
    refreshSentenceAnalysis: vi.fn(),
    lookupWord: vi.fn(),
  },
  readerStore: {
    currentBook: {
      id: 1,
      language: 'en',
    },
    currentPage: {
      bookId: 1,
      pageNum: 1,
      type: 'text',
      content: '<span data-raw-sent="First%20sentence."></span><span data-raw-sent="Second%20sentence."></span>',
    },
  },
}))

vi.mock('~/03.domain/reading', () => ({
  useReadingStore: () => ({ ...mocks.readerStore, currentPageDictionary: {} }),
}))

vi.mock('~/03.domain/repositories', () => ({
  useRepos: () => ({ analysis: mocks.analysisRepo }),
}))

vi.mock('~/00.infrastructure/telemetry/use-tracking', () => ({
  useTracking: () => ({ trackEvent: vi.fn() }),
}))

vi.mock('~/01.shared/locales/i18n', () => ({
  i18n: { global: { t: (key: string) => key } },
}))

describe('analysisStore page queue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    localStorage.clear()
    localStorage.setItem('global-app-language', 'ru')
    mocks.analysisRepo.getLocalAnalysis.mockResolvedValue(null)
    mocks.analysisRepo.getLocalAnalyses.mockResolvedValue(new Map())
    mocks.analysisRepo.checkCache.mockResolvedValue({ results: [] })
  })

  it('reads the page in one batch and ignores a late result after cancellation', async () => {
    const store = useAnalysisStore()
    const options = { sentences: true, words: false, ttsSentences: false, ttsWords: false }
    const hits = new Map([
      ['First sentence.', { translation: 'Первое.' }],
      ['Second sentence.', { translation: 'Второе.' }],
    ])
    let resolveCache!: (value: typeof hits) => void
    mocks.analysisRepo.getLocalAnalyses.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCache = resolve
    }))

    await store.analyzeWholePage(options)
    expect(mocks.analysisRepo.getLocalAnalyses).toHaveBeenCalledExactlyOnceWith([...hits.keys()], 'en')
    store.cancelPageAnalysis()
    resolveCache(hits)
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(store.analysisHistory).toHaveLength(0)
    expect(store.queueDone).toBe(0)
    expect(store.isQueueProcessing).toBe(false)
    mocks.analysisRepo.getLocalAnalyses.mockResolvedValueOnce(hits)
    await store.analyzeWholePage(options)
    await vi.waitFor(() => expect(store.isQueueProcessing).toBe(false))
    expect(store.analysisHistory).toHaveLength(2)
    expect(store.pageAnalysisSentencesCurrent).toBe(2)
    expect(mocks.analysisRepo.checkCache).not.toHaveBeenCalled()
  })

  it('finishes page analysis when an LLM batch fails', async () => {
    mocks.analysisRepo.analyzeBatch.mockRejectedValue(new Error('LLM unavailable'))
    const store = useAnalysisStore()

    await store.analyzeWholePage({
      sentences: true,
      words: false,
      ttsSentences: false,
      ttsWords: false,
    }, true)

    await vi.waitFor(() => {
      expect(store.isQueueProcessing).toBe(false)
    })

    expect(store.pageAnalysisSentencesCurrent).toBe(2)
    expect(store.pageAnalysisSentencesTotal).toBe(2)
    expect(store.isAutoPageAnalysisActive).toBe(false)
    expect(store.taskQueue).toHaveLength(0)
  })

  it('opens a standalone word popover before the dictionary request finishes and keeps it closed after dismissal', async () => {
    let resolveLookup!: (result: { transcription: string, translation: string }) => void
    mocks.analysisRepo.lookupWord.mockImplementation(() => new Promise((resolve) => {
      resolveLookup = resolve
    }))
    const store = useAnalysisStore()
    const target = document.createElement('div')

    const lookup = store.lookupStandaloneWord('Her', 'r', target)

    expect(store.wordPopover).toMatchObject({ word: 'Her', isLoading: true, contextBookId: 1 })
    expect(store.wordPopover?.target).toBe(target)
    expect(mocks.analysisRepo.lookupWord).toHaveBeenCalledWith(1, 'Her', expect.any(AbortSignal))

    store.closePopover()
    resolveLookup({ transcription: '', translation: 'её' })
    await lookup

    expect(store.wordPopover).toBeNull()
  })

  it('uses the quote language and book for word analysis, independent of the open reader', async () => {
    const store = useAnalysisStore()
    const source = { bookId: 12, language: 'zh' }
    const sentence = '也掉了十几斤。'
    mocks.analysisRepo.lookupWord.mockResolvedValueOnce({ transcription: 'diào', translation: 'падать' })
    mocks.analysisRepo.getLocalAnalysis.mockResolvedValueOnce({ translation: 'падать' })

    await store.handleWordClick(
      '掉',
      'unknown',
      1,
      0,
      document.createElement('button'),
      sentence,
      source,
    )

    expect(mocks.analysisRepo.lookupWord).toHaveBeenCalledWith(
      0,
      '掉',
      expect.any(AbortSignal),
      'zh',
    )
    expect(mocks.analysisRepo.getLocalAnalysis).toHaveBeenCalledWith('掉', 'zh')
    expect(store.wordPopover).toMatchObject({
      source,
      contextSentence: sentence,
      contextBookId: 12,
      isLoading: false,
      translation: 'падать',
    })
  })

  it('replaces the cached result in the dialog and reading history after refreshing', async () => {
    const store = useAnalysisStore()
    const sentence = 'We started early and finished before noon.'
    const old = { translation: 'Старый перевод', grammarRules: [{ pattern: 'past simple' }] }
    const fresh = { translation: 'Новый перевод', grammarRules: [{ pattern: 'past simple' }, { pattern: 'before + time' }] }
    mocks.analysisRepo.getLocalAnalysis.mockResolvedValueOnce(old)
    mocks.analysisRepo.refreshSentenceAnalysis.mockResolvedValueOnce(fresh)

    await store.handleSentenceAnalysis(sentence, 'Context')
    const refreshing = store.refreshSentenceAnalysis()

    expect(store.sidebarAnalysis).toEqual(old)
    expect(store.isAnalyzing).toBe(true)
    await refreshing

    expect(mocks.analysisRepo.refreshSentenceAnalysis).toHaveBeenCalledExactlyOnceWith(
      1,
      sentence,
      'en',
      'Context',
      expect.any(AbortSignal),
      { targetLanguage: 'ru' },
    )
    expect(store.sidebarAnalysis).toEqual(fresh)
    expect(store.analysisHistory).toEqual([{ sentence, analysis: fresh, timestamp: expect.any(Number) }])
    expect(store.isAnalyzing).toBe(false)
    await store.handleSentenceAnalysis(sentence)
    expect(store.sidebarAnalysis).toEqual(fresh)
  })

  it('does not replace another sentence when the previous refresh finishes late', async () => {
    const store = useAnalysisStore()
    const first = { translation: 'Первое предложение' }
    const next = { translation: 'Следующее предложение' }
    let finishRefresh!: (result: typeof first) => void
    mocks.analysisRepo.getLocalAnalysis.mockResolvedValueOnce(first).mockResolvedValueOnce(next)
    mocks.analysisRepo.refreshSentenceAnalysis.mockImplementationOnce(() => new Promise((resolve) => {
      finishRefresh = resolve
    }))

    await store.handleSentenceAnalysis('First sentence.')
    const refreshing = store.refreshSentenceAnalysis()
    await store.handleSentenceAnalysis('Second sentence.')
    finishRefresh({ translation: 'Обновлённое предложение' })
    await refreshing

    expect(store.sidebarSentence).toBe('Second sentence.')
    expect(store.sidebarAnalysis).toEqual(next)
    expect(store.isAnalyzing).toBe(false)
  })

  it('hydrates locally cached sentence translations for a page without duplicating existing entries', async () => {
    const store = useAnalysisStore()
    store.analysisHistory = [{
      sentence: 'First sentence.',
      analysis: { transcription: '', translation: 'Уже в памяти', grammarRules: [], vocabulary: [] },
      timestamp: 1,
    }]
    mocks.analysisRepo.getLocalAnalyses.mockResolvedValueOnce(new Map([
      ['Second sentence.', { transcription: '', translation: 'Из кэша', grammarRules: [], vocabulary: [] }],
    ]))

    await store.hydratePageLocalTranslations(mocks.readerStore.currentBook as never, mocks.readerStore.currentPage as never)

    expect(mocks.analysisRepo.getLocalAnalyses).toHaveBeenCalledWith(['Second sentence.'], 'en')
    expect(store.analysisHistory).toHaveLength(2)
    expect(store.analysisHistory[0]).toMatchObject({
      sentence: 'Second sentence.',
      analysis: { translation: 'Из кэша' },
    })
  })

  it('ignores late local hydration results when aborted', async () => {
    const store = useAnalysisStore()
    const controller = new AbortController()
    let resolveLookup!: (result: Map<string, { translation: string }>) => void
    mocks.analysisRepo.getLocalAnalyses.mockImplementationOnce(() => new Promise((resolve) => {
      resolveLookup = resolve
    }))

    const hydration = store.hydratePageLocalTranslations(mocks.readerStore.currentBook as never, mocks.readerStore.currentPage as never, controller.signal)
    controller.abort()
    resolveLookup(new Map([['First sentence.', { translation: 'Поздно' }]]))
    await hydration

    expect(store.analysisHistory).toHaveLength(0)
  })

  it('ignores late local hydration results after history is cleared', async () => {
    const store = useAnalysisStore()
    let resolveLookup!: (result: Map<string, { translation: string }>) => void
    mocks.analysisRepo.getLocalAnalyses.mockImplementationOnce(() => new Promise((resolve) => {
      resolveLookup = resolve
    }))

    const hydration = store.hydratePageLocalTranslations(mocks.readerStore.currentBook as never, mocks.readerStore.currentPage as never)
    store.clearHistory()
    resolveLookup(new Map([['First sentence.', { translation: 'Поздно' }]]))
    await hydration

    expect(store.analysisHistory).toHaveLength(0)
  })
})
