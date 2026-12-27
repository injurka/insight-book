import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useBookSyncSections } from './use-book-sync-sections'

const { mockedSyncProgress, mockedSyncOptions, mockedLibraryState } = vi.hoisted(() => ({
  mockedSyncProgress: {
    value: {
      pagesTotal: 484,
      pagesDone: 232,
      sentencesTotal: 171,
      sentencesDone: 171,
      sentencesFromCache: 41,
      wordsTotal: 0,
      wordsDone: 0,
      wordsFromCache: 0,
      ttsTotal: 171,
      ttsDone: 171,
      ttsFromCache: 26,
      totalPreloadedCache: 0,
      currentTask: '',
    },
  },
  mockedSyncOptions: {
    value: {
      cachePages: true,
      analyzeSentences: true,
      analyzeWords: false,
      ttsSentences: true,
      ttsWords: false,
    },
  },
  mockedLibraryState: {
    currentBookInfo: {
      id: 1,
      totalPages: 484,
      stats: {
        totalSentences: 10402,
        totalWords: 9281,
      },
    },
  },
}))

vi.mock('~/03.domain/book', () => ({ useBookStore: () => mockedLibraryState }))
vi.mock('../store/book-sync.store', () => ({
  useBookSyncStore: () => ({
    ...mockedLibraryState,
    get syncProgress() { return mockedSyncProgress.value },
    get syncOptions() { return mockedSyncOptions.value },
    syncState: 'running',
  }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

describe('useBookSyncSections', () => {
  beforeEach(() => {
    mockedSyncProgress.value.pagesDone = 232
    mockedSyncProgress.value.pagesTotal = 484
    mockedSyncProgress.value.sentencesDone = 171
    mockedSyncProgress.value.sentencesTotal = 171
    mockedSyncProgress.value.ttsDone = 171
    mockedSyncProgress.value.ttsTotal = 171
  })

  it('calculates real percentage for sentences using estimatedTotal instead of pagePercent', () => {
    const isFinished = ref(false)
    const { sections } = useBookSyncSections(isFinished)

    const pagesSection = sections.value.find(s => s.key === 'pages')
    const sentencesSection = sections.value.find(s => s.key === 'sentences')
    const ttsSection = sections.value.find(s => s.key === 'tts')

    expect(pagesSection).toBeDefined()
    expect(pagesSection?.percent).toBe(48) // 232 / 484 = ~48%

    expect(sentencesSection).toBeDefined()
    // 171 out of 10 402 is ~1.64% -> 2%, NOT 48%!
    expect(sentencesSection?.percent).toBe(2)
    expect(sentencesSection?.estimatedTotal).toBe(10402)

    expect(ttsSection).toBeDefined()
    // 171 out of 10 402 is ~1.64% -> 2%, NOT 48%!
    expect(ttsSection?.percent).toBe(2)
    expect(ttsSection?.estimatedTotal).toBe(10402)
  })

  it('keeps the measured percentage if a completed run has missing audio', () => {
    mockedSyncProgress.value.ttsDone = 0
    const { sections } = useBookSyncSections(ref(true))
    expect(sections.value.find(section => section.key === 'tts')?.percent).toBe(0)
  })

  it('returns 100% once all sections are complete', () => {
    mockedSyncProgress.value.pagesDone = mockedSyncProgress.value.pagesTotal
    const isFinished = ref(true)
    const { sections } = useBookSyncSections(isFinished)

    for (const section of sections.value) {
      expect(section.percent).toBe(100)
      expect(section.status).toBe('done')
    }
  })
})
