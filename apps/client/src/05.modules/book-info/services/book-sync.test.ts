import type { Book, PagePayload } from '~/01.shared/types/models'
import { createPinia, setActivePinia } from 'pinia'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadLanguageAsync, localePromise } from '~/01.shared/locales/i18n'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { useBookSync } from './book-sync.service'

let sync: ReturnType<typeof useBookSync>

const hoisted = vi.hoisted(() => {
  const bookRepo = {
    getToc: vi.fn(),
    saveLocalToc: vi.fn(),
    getLocalCover: vi.fn(),
    fetchImageBlob: vi.fn(),
    saveLocalCover: vi.fn(),
    getPage: vi.fn(),
    missingBookPages: vi.fn(),
    checkMangaCache: vi.fn(),
    getMangaOcr: vi.fn(),
    getLocalImage: vi.fn(),
    saveLocalImage: vi.fn(),
    getPageDict: vi.fn(),
  }
  const analysisRepo = {
    getAllCacheAll: vi.fn(),
    getLocalAnalyses: vi.fn(),
    checkCache: vi.fn(),
    analyzeBatch: vi.fn(),
    saveLocalAnalyses: vi.fn(),
    getLocalTts: vi.fn(),
    generateTts: vi.fn(),
    saveLocalTts: vi.fn(),
  }

  return {
    bookRepo,
    analysisRepo,
    repos: { book: bookRepo, analysis: analysisRepo },
    trackEvent: vi.fn(),
    libraryState: {
      books: [] as Book[],
      currentBookInfo: null as Book | null,
    },
  }
})

vi.mock('~/01.shared/lib/manga-image', () => ({
  decodeMangaImage: vi.fn().mockResolvedValue('blob:test'),
}))

vi.mock('~/03.domain/repositories', () => ({
  useRepos: () => hoisted.repos,
}))

vi.mock('~/00.infrastructure/telemetry/use-tracking', () => ({
  useTracking: () => ({
    trackEvent: hoisted.trackEvent,
    identifyUser: vi.fn(),
    trackPageview: vi.fn(),
  }),
}))

function startWholeBookSync(bookId: number, options: Parameters<typeof sync.startWholeBookSync>[1]) {
  const book = hoisted.libraryState.books.find(b => b.id === bookId) || hoisted.libraryState.currentBookInfo

  return sync.startWholeBookSync(book, options)
}

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 1,
    title: 'Test Book',
    author: null,
    coverUrl: 'https://cdn.example.com/cover.jpg',
    filePath: '/books/test.epub',
    language: 'en',
    totalPages: 10,
    currentPage: null,
    createdAt: '2024-01-01',
    ...overrides,
  }
}

function makeTextPage(pageNum: number, sentences: string[] = [], words: string[] = []): PagePayload {
  const sentHtml = sentences
    .map(s => `<span data-raw-sent="${encodeURIComponent(s)}">${s}</span>`)
    .join('')
  const wordHtml = words
    .map(w => `<span data-word="${encodeURIComponent(w)}" data-pos="noun">${w}</span>`)
    .join('')

  return {
    bookId: 1,
    pageNum,
    totalPages: 10,
    content: `<p>${sentHtml}${wordHtml}</p>`,
    type: 'epub',
  }
}

function makeMangaPage(pageNum: number): PagePayload {
  return {
    bookId: 1,
    pageNum,
    totalPages: 10,
    content: '',
    type: 'manga',
    imageUrl: `https://cdn.example.com/page-${pageNum}.jpg`,
  }
}

const baseOptions = {
  cachePages: true,
  analyzeSentences: false,
  analyzeWords: false,
  ttsSentences: false,
  ttsWords: false,
}

describe('startWholeBookSync', () => {
  beforeAll(async () => {
    await localePromise
    await loadLanguageAsync('ru')
  })

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()

    sync = useBookSync()
    hoisted.libraryState.books = [makeBook()]
    hoisted.libraryState.currentBookInfo = null

    const settings = useGlobalSettingsStore()
    settings.appLanguage = 'ru'
    settings.ttsVoice = 'Kore'
    settings.useCustomLlm = false

    hoisted.bookRepo.getToc.mockResolvedValue([])
    hoisted.bookRepo.saveLocalToc.mockResolvedValue(undefined)
    hoisted.bookRepo.getLocalCover.mockResolvedValue(null)
    hoisted.bookRepo.fetchImageBlob.mockResolvedValue(new Blob(['img'], { type: 'image/jpeg' }))
    hoisted.bookRepo.saveLocalCover.mockResolvedValue(undefined)
    hoisted.bookRepo.getPage.mockImplementation(async (_id: number, num: number) => makeTextPage(num))
    hoisted.bookRepo.getLocalImage.mockResolvedValue(null)
    hoisted.bookRepo.saveLocalImage.mockResolvedValue(undefined)
    hoisted.bookRepo.getPageDict.mockResolvedValue({})
    hoisted.bookRepo.missingBookPages.mockResolvedValue([])

    hoisted.analysisRepo.getAllCacheAll.mockResolvedValue({ results: [] })
    hoisted.analysisRepo.getLocalAnalyses.mockResolvedValue(new Map())
    hoisted.analysisRepo.checkCache.mockResolvedValue({ results: [] })
    hoisted.analysisRepo.analyzeBatch.mockResolvedValue({ results: [] })
    hoisted.analysisRepo.saveLocalAnalyses.mockResolvedValue(true)
    hoisted.analysisRepo.getLocalTts.mockResolvedValue(null)
    hoisted.analysisRepo.generateTts.mockResolvedValue({ audioBase64: 'QUJD' })
    hoisted.analysisRepo.saveLocalTts.mockResolvedValue(true)
  })

  it('isolates cancelled requests from a new download and keeps its controller active', async () => {
    const { bookRepo } = hoisted
    const old = Promise.withResolvers<never[]>()
    const current = Promise.withResolvers<never[]>()
    bookRepo.getToc.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const first = startWholeBookSync(1, baseOptions)
    sync.cancelSync()
    const second = startWholeBookSync(1, baseOptions)
    old.resolve([])
    await first
    expect(sync.syncState.value).toBe('running')
    expect(bookRepo.getPage).not.toHaveBeenCalled()
    expect(bookRepo.getToc.mock.calls[0][1].aborted).toBe(true)
    expect(bookRepo.getToc.mock.calls[1][1].aborted).toBe(false)
    sync.cancelSync()
    expect(bookRepo.getToc.mock.calls[1][1].aborted).toBe(true)
    current.resolve([])
    await second
    expect(sync.syncState.value).toBe('idle')
  })

  it('only synchronizes selected pages and preserves that scope when retrying missing OCR', async () => {
    const { bookRepo, analysisRepo } = hoisted
    const book = makeBook({ type: 'manga', totalPages: 8 })
    const options = { ...baseOptions, analyzeSentences: true, selectedPages: [5, 2, 3, 5, 12, 0] }
    bookRepo.getPage.mockImplementation(async (_id: number, num: number) => makeMangaPage(num))
    bookRepo.getMangaOcr.mockImplementation(async (page: PagePayload) => ({ ...page, ocrBlocks: [], ocrVersion: 'v2' }))
    bookRepo.checkMangaCache.mockResolvedValueOnce({ missing: [], unrecognized: [3] })
      .mockResolvedValueOnce({ missing: [], unrecognized: [] })
    await sync.startWholeBookSync(book, options)
    expect(sync.syncState.value).toBe('error')
    expect(sync.syncProgress.value).toMatchObject({ pagesDone: 2, pagesTotal: 3, unrecognized: [3] })
    await sync.startWholeBookSync(book, { ...options, retryPages: [3, 3, 7] })
    expect(analysisRepo.getAllCacheAll).not.toHaveBeenCalled()
    expect(bookRepo.getPage.mock.calls.map(call => call[1])).toEqual([2, 3, 5, 3])
    expect(bookRepo.checkMangaCache).toHaveBeenLastCalledWith(1, 8, { images: true, ocr: true, pages: [2, 3, 5] })
    expect(sync.syncProgress.value).toMatchObject({ pagesDone: 3, pagesTotal: 3 })
    expect(sync.syncState.value).toBe('finished')
  })

  it('does not expand an empty selection to the entire book', async () => {
    await startWholeBookSync(1, { ...baseOptions, selectedPages: [] })
    expect(hoisted.bookRepo.getPage).not.toHaveBeenCalled()
    expect(sync.syncState.value).toBe('idle')
  })

  it('detects partial batch responses even if a result is duplicated', async () => {
    hoisted.bookRepo.getPage.mockResolvedValueOnce(makeTextPage(1, ['First.', 'Second.']))
    hoisted.analysisRepo.analyzeBatch.mockImplementationOnce(async (_id, items) => {
      const result = { id: items[0].id, analysis: { translation: 'Первое.' } }

      return { results: [result, result] }
    })
    await sync.startWholeBookSync(makeBook({ totalPages: 1 }), { ...baseOptions, analyzeSentences: true })
    expect(sync.syncProgress.value).toMatchObject({ sentencesTotal: 2, sentencesDone: 1, analysisFailed: [1] })
    expect(sync.syncErrorCode.value).toBe('PARTIAL_SYNC')
  })

  it('reports failed local writes without counting them as cached', async () => {
    hoisted.bookRepo.getPage.mockResolvedValueOnce(makeTextPage(1, ['First.']))
    hoisted.analysisRepo.checkCache.mockResolvedValueOnce({ results: [{ sentence: 'First.', analysis: {} }] })
    hoisted.analysisRepo.saveLocalAnalyses.mockResolvedValueOnce(false)
    hoisted.analysisRepo.saveLocalTts.mockResolvedValueOnce(false)
    await sync.startWholeBookSync(makeBook({ totalPages: 1 }), { ...baseOptions, analyzeSentences: true, ttsSentences: true })
    expect(sync.syncProgress.value).toMatchObject({
      sentencesDone: 0,
      ttsDone: 0,
      pagesDone: 0,
      audioFailed: [1],
      analysisFailed: [1],
    })
    expect(sync.syncErrorCode.value).toBe('PARTIAL_SYNC')
  })

  it('does nothing when the book is not found', async () => {
    hoisted.libraryState.books = []

    await startWholeBookSync(999, baseOptions)

    expect(hoisted.bookRepo.getPage).not.toHaveBeenCalled()
    expect(sync.syncState.value).toBe('idle')
  })

  it('caches toc, cover and every page for a 10-page book', async () => {
    await startWholeBookSync(1, baseOptions)

    expect(hoisted.trackEvent).toHaveBeenCalledWith('book_sync_started', expect.objectContaining({ cachePages: true }))

    expect(hoisted.bookRepo.getToc).toHaveBeenCalledWith(1, expect.any(AbortSignal))
    expect(hoisted.bookRepo.saveLocalToc).toHaveBeenCalledWith(1, [])

    expect(hoisted.bookRepo.getLocalCover).toHaveBeenCalledWith(1)
    expect(hoisted.bookRepo.fetchImageBlob).toHaveBeenCalledWith('https://cdn.example.com/cover.jpg', { signal: expect.any(AbortSignal) })
    expect(hoisted.bookRepo.saveLocalCover).toHaveBeenCalledTimes(1)

    expect(hoisted.bookRepo.getPage).toHaveBeenCalledTimes(10)

    for (let i = 1; i <= 10; i++) {
      expect(hoisted.bookRepo.getPage).toHaveBeenNthCalledWith(
        i,
        1,
        i,
        true,
        { signal: expect.any(AbortSignal), requireSavedPage: true },
      )
    }

    expect(hoisted.bookRepo.getPageDict).not.toHaveBeenCalled()

    expect(sync.syncProgress.value.pagesTotal).toBe(10)
    expect(sync.syncProgress.value.pagesDone).toBe(10)
    expect(sync.syncState.value).toBe('finished')
    expect(sync.syncProgress.value.currentTask).toBe('Успешно завершено!')
  })

  it('skips cover download when a local cover already exists', async () => {
    hoisted.libraryState.books = [makeBook({ localCoverUrl: null })]
    hoisted.bookRepo.getLocalCover.mockResolvedValue(new Blob(['cached']))

    await startWholeBookSync(1, baseOptions)

    expect(hoisted.bookRepo.fetchImageBlob).not.toHaveBeenCalled()
    expect(hoisted.bookRepo.saveLocalCover).not.toHaveBeenCalled()
    expect(sync.syncState.value).toBe('finished')
  })

  it('skips cover download when the book already has localCoverUrl', async () => {
    hoisted.libraryState.books = [makeBook({ localCoverUrl: 'blob:existing' })]

    await startWholeBookSync(1, baseOptions)

    expect(hoisted.bookRepo.fetchImageBlob).not.toHaveBeenCalled()
    expect(sync.syncState.value).toBe('finished')
  })

  it('continues the sync when cover caching fails', async () => {
    hoisted.bookRepo.fetchImageBlob.mockRejectedValue(new Error('network down'))

    await startWholeBookSync(1, baseOptions)

    expect(hoisted.bookRepo.getPage).toHaveBeenCalledTimes(10)
    expect(sync.syncState.value).toBe('finished')
  })

  it('does not report OCR-only downloads as successful when the text was not persisted', async () => {
    const repo = hoisted.bookRepo
    repo.getPage.mockResolvedValueOnce(makeMangaPage(1))
    repo.getMangaOcr.mockResolvedValueOnce({ ...makeMangaPage(1), ocrVersion: 'v2', ocrBlocks: [] })
    repo.checkMangaCache.mockResolvedValueOnce({ missing: [], unrecognized: [1] })
    await sync.startWholeBookSync(makeBook({ type: 'manga', totalPages: 1 }), { ...baseOptions, cachePages: false, cacheOcr: true })
    expect(repo.checkMangaCache).toHaveBeenCalledWith(1, 1, { images: false, ocr: true })
    expect(repo.saveLocalImage).not.toHaveBeenCalled()
    expect(sync.syncState.value).toBe('error')
    expect(sync.syncProgress.value.unrecognized).toEqual([1])
  })

  it('reports an evicted image, a failed OCR and a storage quota failure separately', async () => {
    const repo = hoisted.bookRepo
    repo.getPage.mockImplementation(async (_id: number, num: number) => makeMangaPage(num))
    repo.getMangaOcr.mockRejectedValueOnce(new Error('OCR unavailable'))
      .mockImplementation(async (page: PagePayload) => ({ ...page, ocrBlocks: [], ocrVersion: 'v2' }))
    repo.saveLocalImage.mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'))
    repo.checkMangaCache.mockResolvedValue({ missing: [1, 3], unrecognized: [2] })
    await sync.startWholeBookSync(makeBook({ type: 'manga', totalPages: 4 }), { ...baseOptions, cacheOcr: true })
    expect(sync.syncProgress.value.missing).toEqual([1, 3])
    expect(sync.syncProgress.value.unrecognized).toEqual([2])
    expect(sync.syncProgress.value.pagesDone).toBe(1)
    expect(sync.syncErrorCode.value).toBe('PARTIAL_SYNC')
  })

  it('downloads missing images for manga pages only', async () => {
    hoisted.bookRepo.getPage.mockImplementation(async (_id: number, num: number) => makeMangaPage(num))
    hoisted.bookRepo.getLocalImage.mockImplementation(async (_id: number, num: number) => {
      // pages 2 and 5 are already cached
      return num === 2 || num === 5 ? new Blob(['cached']) : null
    })

    await startWholeBookSync(1, baseOptions)

    expect(hoisted.bookRepo.getLocalImage).toHaveBeenCalledTimes(10)
    expect(hoisted.bookRepo.saveLocalImage).toHaveBeenCalledTimes(8)

    for (let i = 1; i <= 10; i++) {
      if (i === 2 || i === 5)
        continue

      expect(hoisted.bookRepo.fetchImageBlob).toHaveBeenCalledWith(`https://cdn.example.com/page-${i}.jpg`, { signal: expect.any(AbortSignal) })
    }

    expect(sync.syncState.value).toBe('finished')
  })

  it('does not download images for text pages', async () => {
    await startWholeBookSync(1, baseOptions)

    expect(hoisted.bookRepo.getLocalImage).not.toHaveBeenCalled()
    expect(hoisted.bookRepo.saveLocalImage).not.toHaveBeenCalled()
  })

  it('continues the sync when an image download fails', async () => {
    hoisted.bookRepo.getPage.mockImplementation(async (_id: number, num: number) => makeMangaPage(num))
    hoisted.bookRepo.fetchImageBlob.mockImplementation(async (url: string) => {
      if (url.includes('page-4'))
        throw new Error('image fetch failed')

      return new Blob(['img'])
    })

    await startWholeBookSync(1, baseOptions)

    expect(hoisted.bookRepo.saveLocalImage).toHaveBeenCalledTimes(9)
    expect(sync.syncProgress.value.pagesDone).toBe(9)
    expect(sync.syncProgress.value.missing).toEqual([4])
    expect(sync.syncState.value).toBe('error')
    expect(sync.syncErrorCode.value).toBe('PARTIAL_SYNC')
  })

  it('generates TTS for extracted sentences and tracks tts progress', async () => {
    hoisted.bookRepo.getPage.mockImplementation(async (_id: number, num: number) =>
      makeTextPage(num, [`Sentence A${num}.`, `Sentence B${num}.`]))

    await startWholeBookSync(1, { ...baseOptions, ttsSentences: true })

    expect(hoisted.analysisRepo.generateTts).toHaveBeenCalledTimes(20)
    expect(hoisted.analysisRepo.generateTts).toHaveBeenCalledWith(
      1,
      'Sentence A1.',
      'Kore',
      expect.any(AbortSignal),
    )
    expect(hoisted.analysisRepo.saveLocalTts).toHaveBeenCalledWith('mp3_v1_1_Kore_sentence a1.', 'QUJD', undefined)
    expect(sync.syncProgress.value.ttsTotal).toBe(20)
    expect(sync.syncProgress.value.ttsDone).toBe(20)
    expect(sync.syncState.value).toBe('finished')
  })

  it('skips TTS generation for items already cached locally', async () => {
    hoisted.bookRepo.getPage.mockImplementation(async (_id: number, num: number) =>
      makeTextPage(num, [`Sentence A${num}.`]))
    hoisted.analysisRepo.getLocalTts.mockImplementation(async (key: string) =>
      key.endsWith('sentence a1.') ? new Blob(['audio']) : null)

    await startWholeBookSync(1, { ...baseOptions, ttsSentences: true })

    expect(hoisted.analysisRepo.generateTts).toHaveBeenCalledTimes(9)
    expect(sync.syncProgress.value.ttsTotal).toBe(10)
    expect(sync.syncProgress.value.ttsDone).toBe(10)
    expect(sync.syncProgress.value.ttsFromCache).toBe(1)
  })

  it('continues TTS sync when generation fails for an item', async () => {
    hoisted.bookRepo.getPage.mockImplementation(async (_id: number, num: number) =>
      makeTextPage(num, [`Sentence A${num}.`]))
    hoisted.analysisRepo.generateTts.mockImplementation(async (_id: number, text: string) => {
      if (text === 'Sentence A5.')
        throw new Error('tts failed')

      return { audioBase64: 'QUJD' }
    })

    await startWholeBookSync(1, { ...baseOptions, ttsSentences: true })

    expect(sync.syncProgress.value.ttsDone).toBe(9)
    expect(sync.syncProgress.value.audioFailed).toEqual([5])
    expect(sync.syncState.value).toBe('error')
    expect(sync.syncErrorCode.value).toBe('PARTIAL_SYNC')
  })

  it('analyzes missing sentences via server cache check and batch analysis', async () => {
    hoisted.bookRepo.getPage.mockImplementation(async () =>
      makeTextPage(1, ['Cached on server.', 'Needs analysis.']))
    hoisted.libraryState.books = [makeBook({ totalPages: 1 })]
    hoisted.bookRepo.getPageDict.mockResolvedValue({})
    const serverAnalysis = { meanings: [] }
    hoisted.analysisRepo.checkCache.mockResolvedValue({
      results: [{ sentence: 'Cached on server.', analysis: serverAnalysis }],
    })
    hoisted.analysisRepo.analyzeBatch.mockImplementation(async (_id: number, items: { id: string | number }[]) => ({
      results: items.map((it: { id: string | number }) => ({ id: it.id, analysis: { meanings: ['llm'] } })),
    }))

    await startWholeBookSync(1, { ...baseOptions, analyzeSentences: true })

    expect(hoisted.analysisRepo.checkCache).toHaveBeenCalledWith(
      1,
      [
        { text: 'Cached on server.', type: 'sentence' },
        { text: 'Needs analysis.', type: 'sentence' },
      ],
      'en',
      expect.any(AbortSignal),
    )
    // Server-cached sentence is stored locally without LLM analysis
    expect(hoisted.analysisRepo.saveLocalAnalyses).toHaveBeenCalledWith([{ sentence: 'Cached on server.', analysis: serverAnalysis }], 'en', 'ru')
    // Only the missing sentence goes to analyzeBatch
    expect(hoisted.analysisRepo.analyzeBatch).toHaveBeenCalledTimes(1)
    const batchItems = hoisted.analysisRepo.analyzeBatch.mock.calls[0][1]
    expect(batchItems).toHaveLength(1)
    expect(batchItems[0].sentence).toBe('Needs analysis.')
    expect(hoisted.analysisRepo.saveLocalAnalyses).toHaveBeenCalledWith([{ sentence: 'Needs analysis.', analysis: { meanings: ['llm'] } }], 'en', 'ru')

    expect(sync.syncProgress.value.sentencesTotal).toBe(2)
    expect(sync.syncProgress.value.sentencesDone).toBe(2)
    expect(sync.syncProgress.value.sentencesFromCache).toBe(1)
    expect(sync.syncState.value).toBe('finished')
  })

  it('reports evicted EPUB pages at completion after the download initially succeeded', async () => {
    hoisted.libraryState.books = [makeBook({ totalPages: 3 })]
    hoisted.bookRepo.missingBookPages.mockResolvedValueOnce([1, 2])
    await startWholeBookSync(1, baseOptions)
    expect(sync.syncErrorCode.value).toBe('PARTIAL_SYNC')
    expect(sync.syncProgress.value).toMatchObject({ missing: [1, 2], pagesTotal: 3, pagesDone: 1 })
  })

  it('loads missing analyses in bounded batches without fetching the entire book', async () => {
    hoisted.libraryState.books = [makeBook({ totalPages: 1 })]
    const lines = Array.from({ length: 68 }, (_, n) => `Sentence ${n}.`)
    hoisted.bookRepo.getPage.mockResolvedValueOnce(makeTextPage(1, lines))
    hoisted.analysisRepo.checkCache.mockImplementation(async (_id: number, items: { text: string }[]) => ({
      results: items.map(item => ({ sentence: item.text, analysis: { meanings: [] } })),
    }))
    await startWholeBookSync(1, { ...baseOptions, analyzeSentences: true })
    expect(hoisted.analysisRepo.getAllCacheAll).not.toHaveBeenCalled()
    expect(hoisted.analysisRepo.getLocalAnalyses).toHaveBeenCalledTimes(1)
    expect(hoisted.analysisRepo.saveLocalAnalyses.mock.calls.map(args => args[0].length)).toEqual([32, 32, 4])
    expect(hoisted.analysisRepo.analyzeBatch).not.toHaveBeenCalled()
    expect(sync.syncProgress.value.totalPreloadedCache).toBe(68)
    expect(sync.syncState.value).toBe('finished')

    hoisted.bookRepo.getPage.mockResolvedValueOnce(makeTextPage(1, lines))
    hoisted.analysisRepo.getLocalAnalyses.mockResolvedValueOnce(new Map(lines.map(text => [text, { meanings: [] }])))
    await startWholeBookSync(1, { ...baseOptions, analyzeSentences: true })
    expect(hoisted.analysisRepo.checkCache).toHaveBeenCalledTimes(3)
    expect(hoisted.analysisRepo.saveLocalAnalyses).toHaveBeenCalledTimes(3)
    expect(hoisted.analysisRepo.analyzeBatch).not.toHaveBeenCalled()
    expect(sync.syncProgress.value.sentencesFromCache).toBe(68)
    expect(sync.syncState.value).toBe('finished')
  })

  it('skips analysis for sentences already in local cache', async () => {
    hoisted.libraryState.books = [makeBook({ totalPages: 1 })]
    hoisted.bookRepo.getPage.mockImplementation(async () => makeTextPage(1, ['Already known.']))
    hoisted.analysisRepo.getLocalAnalyses.mockResolvedValue(new Map([['Already known.', { meanings: ['cached'] }]]))

    await startWholeBookSync(1, { ...baseOptions, analyzeSentences: true })

    expect(hoisted.analysisRepo.checkCache).not.toHaveBeenCalled()
    expect(hoisted.analysisRepo.analyzeBatch).not.toHaveBeenCalled()
    expect(sync.syncProgress.value.sentencesDone).toBe(1)
    expect(sync.syncProgress.value.sentencesFromCache).toBe(1)
    expect(sync.syncState.value).toBe('finished')
  })

  it('analyzes missing words and ignores particles with pos "x"', async () => {
    hoisted.libraryState.books = [makeBook({ totalPages: 1 })]
    hoisted.bookRepo.getPage.mockImplementation(async () => ({
      ...makeTextPage(1),
      content: '<span data-word="hello" data-pos="noun">hello</span>'
        + '<span data-word="the" data-pos="x">the</span>',
    }))
    hoisted.analysisRepo.analyzeBatch.mockImplementation(async (_id: number, items: { id: string | number }[]) => ({
      results: items.map((it: { id: string | number }) => ({ id: it.id, analysis: { meanings: ['llm'] } })),
    }))

    await startWholeBookSync(1, { ...baseOptions, analyzeWords: true })

    expect(sync.syncProgress.value.wordsTotal).toBe(1)
    expect(hoisted.analysisRepo.checkCache).toHaveBeenCalledWith(
      1,
      [{ text: 'hello', type: 'word' }],
      'en',
      expect.any(AbortSignal),
    )
    const batchItems = hoisted.analysisRepo.analyzeBatch.mock.calls[0][1]
    expect(batchItems[0].type).toBe('word')
    expect(sync.syncProgress.value.wordsDone).toBe(1)
  })

  it('skips a failed page and continues the sync', async () => {
    hoisted.bookRepo.getPage.mockImplementation(async (_id: number, num: number) => {
      if (num === 5)
        throw new Error('page fetch exploded')

      return makeTextPage(num)
    })

    await startWholeBookSync(1, baseOptions)

    expect(hoisted.bookRepo.getPage).toHaveBeenCalledTimes(10)
    expect(sync.syncProgress.value.pagesDone).toBe(9)
    expect(sync.syncProgress.value.missing).toEqual([5])
    expect(sync.syncState.value).toBe('error')
  })

  it('counts processed pages instead of using the current page number', async () => {
    let resolvePage3: (page: PagePayload) => void = () => undefined
    const page3 = new Promise<PagePayload>((resolve) => {
      resolvePage3 = resolve
    })

    hoisted.libraryState.books = [makeBook({ totalPages: 3 })]
    hoisted.bookRepo.getPage.mockImplementation(async (_id: number, num: number) => {
      if (num === 2)
        throw new Error('page fetch exploded')

      if (num === 3)
        return page3

      return makeTextPage(num)
    })

    const syncPromise = startWholeBookSync(1, baseOptions)
    await vi.waitFor(() => expect(hoisted.bookRepo.getPage).toHaveBeenCalledTimes(3))

    expect(sync.syncProgress.value.currentTask).toContain('Страница 3 из 3')
    expect(sync.syncProgress.value.pagesDone).toBe(1)

    resolvePage3(makeTextPage(3))
    await syncPromise

    expect(sync.syncProgress.value.pagesDone).toBe(2)
    expect(sync.syncState.value).toBe('error')
  })

  it('returns to idle state and aborts in-flight page requests when the sync is cancelled', async () => {
    let pageSignal: AbortSignal | undefined
    hoisted.bookRepo.getPage.mockImplementation(async (
      _id: number,
      num: number,
      _isSync?: boolean,
      options?: { signal?: AbortSignal },
    ) => {
      if (num === 2) {
        pageSignal = options?.signal

        return new Promise<PagePayload>((_resolve, reject) => {
          pageSignal?.addEventListener('abort', () => {
            reject(new DOMException('The request was aborted', 'AbortError'))
          }, { once: true })
          sync.cancelSync()
        })
      }

      return makeTextPage(num)
    })

    await startWholeBookSync(1, baseOptions)

    expect(pageSignal?.aborted).toBe(true)
    expect(hoisted.bookRepo.getPage).toHaveBeenCalledTimes(2)
    expect(sync.syncState.value).toBe('idle')
  })

  it('stops sync immediately and sets error state when token limit is exceeded during analysis', async () => {
    hoisted.libraryState.books = [makeBook({ totalPages: 5 })]
    hoisted.bookRepo.getPage.mockImplementation(async (_id: number, num: number) => makeTextPage(num, [`Sentence on page ${num}`]))
    hoisted.analysisRepo.getLocalAnalyses.mockResolvedValue(new Map())
    hoisted.analysisRepo.checkCache.mockResolvedValue({ results: [] })

    const tokenLimitError = Object.assign(new Error('AI token limit exceeded'), {
      code: 'TOKEN_LIMIT_EXCEEDED',
      status: 403,
    })
    hoisted.analysisRepo.analyzeBatch.mockRejectedValue(tokenLimitError)

    await startWholeBookSync(1, { ...baseOptions, analyzeSentences: true })

    expect(sync.syncState.value).toBe('error')
    expect(sync.syncErrorCode.value).toBe('TOKEN_LIMIT_EXCEEDED')
    expect(sync.syncProgress.value.currentTask).toContain('лимит')
    // Should stop on page 1 and not process pages 2-5
    expect(hoisted.bookRepo.getPage).toHaveBeenCalledTimes(1)
  })

  it('stops sync immediately and sets error state when token limit is exceeded during TTS generation', async () => {
    hoisted.libraryState.books = [makeBook({ totalPages: 5 })]
    hoisted.bookRepo.getPage.mockImplementation(async (_id: number, num: number) => makeTextPage(num, [`Text ${num}`]))
    hoisted.analysisRepo.getLocalTts.mockResolvedValue(null)

    const tokenLimitError = Object.assign(new Error('AI token limit exceeded'), {
      code: 'TOKEN_LIMIT_EXCEEDED',
      status: 403,
    })
    hoisted.analysisRepo.generateTts.mockRejectedValue(tokenLimitError)

    await startWholeBookSync(1, { ...baseOptions, ttsSentences: true })

    expect(sync.syncState.value).toBe('error')
    expect(sync.syncErrorCode.value).toBe('TOKEN_LIMIT_EXCEEDED')
    expect(sync.syncProgress.value.currentTask).toContain('лимит')
    expect(hoisted.bookRepo.getPage).toHaveBeenCalledTimes(1)
  })
})
