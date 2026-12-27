import type { LlmAnalysis } from '~/01.shared/types/models'
import type { TtsCacheMetadata } from '~/01.shared/types/schemas/tts.schema'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DefaultAnalysisRepository } from './analysis.repository'

const apiMocks = vi.hoisted(() => ({
  books: {
    getAllCacheAll: vi.fn(),
    checkCache: vi.fn(),
    analyzeBatch: vi.fn(),
    analyze: vi.fn(),
    lookupWord: vi.fn(),
    generateTts: vi.fn(),
  },
  llm: {
    regenerateWordAnalysis: vi.fn(),
  },
  tts: {
    generate: vi.fn(),
  },
}))

const offlineMocks = vi.hoisted(() => ({
  getCacheScope: vi.fn(),
  getAppLanguage: vi.fn(),
  getAnalysis: vi.fn(),
  getAnalyses: vi.fn(),
  saveAnalysis: vi.fn(),
  getTtsBlob: vi.fn(),
  getTtsMetadata: vi.fn(),
  saveTts: vi.fn(),
}))

vi.mock('~/00.infrastructure/http/api.service', () => ({ api: apiMocks }))
vi.mock('~/00.infrastructure/database/offline.service', () => ({ offlineService: offlineMocks, getAppLanguage: offlineMocks.getAppLanguage, getCacheScope: offlineMocks.getCacheScope }))

const validAnalysis: LlmAnalysis = {
  transcription: 'həˈloʊ',
  translation: 'привет',
  grammarRules: [{ pattern: 'greeting', explanation: 'basic greeting', example: 'Hello!' }],
  vocabulary: [{ word: 'hello', transcription: 'həˈloʊ', meaning: 'привет', usageInContext: 'Hello!' }],
}

const ttsMetadata: TtsCacheMetadata = {
  id: 'tts-1',
  model: 'tts-1',
  provider: 'openai',
  requestedVoice: 'Kore',
  voice: 'alloy',
  createdAt: '2026-11-20T00:00:00Z',
}

describe('analysis repository', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    offlineMocks.getCacheScope.mockReturnValue('u1')
    offlineMocks.getAppLanguage.mockReturnValue('ru')
    offlineMocks.saveAnalysis.mockResolvedValue(undefined)
    offlineMocks.saveTts.mockResolvedValue(undefined)
  })

  it('recognizes saved cards without a translation in a standalone lookup', async () => {
    apiMocks.books.lookupWord.mockResolvedValueOnce({ id: 8, transcription: null, translation: null })

    await expect(new DefaultAnalysisRepository().lookupWord(
      0,
      '处在',
      undefined,
      'zh',
    ))
      .resolves
      .toEqual({ transcription: '', translation: '', isUserDict: true })
  })

  it('regenerates through the server and replaces the local analysis for the requested languages', async () => {
    const repo = new DefaultAnalysisRepository()
    apiMocks.llm.regenerateWordAnalysis.mockResolvedValue(validAnalysis)

    await expect(repo.regenerateWordAnalysis('Hello', 'en', 'ru')).resolves.toEqual(validAnalysis)

    expect(apiMocks.llm.regenerateWordAnalysis).toHaveBeenCalledWith('Hello', 'en', 'ru')
    expect(offlineMocks.getAnalysis).not.toHaveBeenCalled()
    expect(offlineMocks.saveAnalysis).toHaveBeenCalledWith(
      'Hello',
      validAnalysis,
      'en',
      'ru',
    )
  })

  it('keeps the previous local analysis when regeneration fails', async () => {
    const repo = new DefaultAnalysisRepository()
    apiMocks.llm.regenerateWordAnalysis.mockRejectedValue(new Error('Generation failed'))

    await expect(repo.regenerateWordAnalysis('Hello', 'en', 'ru')).rejects.toThrow('Generation failed')
    expect(offlineMocks.saveAnalysis).not.toHaveBeenCalled()
  })

  it('refreshes a sentence through the server and saves it for the original target language', async () => {
    const repo = new DefaultAnalysisRepository()
    const { signal } = new AbortController()
    const options = { targetLanguage: 'ru' }
    apiMocks.books.analyze.mockResolvedValue(validAnalysis)

    await expect(repo.refreshSentenceAnalysis(
      2,
      'Hello!',
      'en',
      'Context',
      signal,
      options,
    )).resolves.toEqual(validAnalysis)

    expect(apiMocks.books.analyze).toHaveBeenCalledWith(
      2,
      'Hello!',
      'en',
      'Context',
      signal,
      'sentence',
      options,
    )
    expect(offlineMocks.getAnalysis).not.toHaveBeenCalled()
    expect(offlineMocks.saveAnalysis).toHaveBeenCalledWith(
      'Hello!',
      validAnalysis,
      'en',
      'ru',
    )
  })

  it('splits an oversized response and stops retrying at a single sentence', async () => {
    const repo = new DefaultAnalysisRepository()
    const tooLarge = Object.assign(new Error('Batch too large'), { status: 413 })
    apiMocks.books.checkCache.mockRejectedValueOnce(tooLarge)
      .mockResolvedValueOnce({ results: [{ sentence: 'A', analysis: validAnalysis }] })
      .mockResolvedValueOnce({ results: [{ sentence: 'B', analysis: validAnalysis }] })
    const items = ['A', 'B'].map(text => ({ text, type: 'sentence' as const }))
    const { results } = await repo.checkCache(1, items, 'en')
    expect(results.map(item => item.sentence)).toEqual(['A', 'B'])
    apiMocks.books.checkCache.mockRejectedValueOnce(tooLarge)
    await expect(repo.checkCache(1, items.slice(0, 1), 'en')).rejects.toBe(tooLarge)
  })

  it('delegates cache-all, checkCache, analyzeBatch and lookupWord to api.books', async () => {
    const controller = new AbortController()
    const repo = new DefaultAnalysisRepository()

    apiMocks.books.getAllCacheAll.mockResolvedValue({ results: [{ sentence: 'Hi', analysis: validAnalysis }] })
    apiMocks.books.checkCache.mockResolvedValue({ results: [] })
    apiMocks.books.analyzeBatch.mockResolvedValue({ results: [{ id: '1', analysis: validAnalysis }] })
    apiMocks.books.lookupWord.mockResolvedValue({ transcription: 'haɪ', translation: 'привет', isUserDict: true })

    await expect(repo.getAllCacheAll(1, 'ru')).resolves.toEqual({ results: [{ sentence: 'Hi', analysis: validAnalysis }] })
    expect(apiMocks.books.getAllCacheAll).toHaveBeenCalledWith(1, 'ru')

    await expect(repo.checkCache(
      1,
      [{ text: 'Hi', type: 'sentence' }],
      'en',
      controller.signal,
    )).resolves.toEqual({ results: [] })
    expect(apiMocks.books.checkCache).toHaveBeenCalledWith(
      1,
      [{ text: 'Hi', type: 'sentence' }],
      'en',
      controller.signal,
    )

    await expect(repo.analyzeBatch(
      1,
      [{ id: '1', sentence: 'Hi', context: 'ctx', type: 'sentence' }],
      'en',
      controller.signal,
    ))
      .resolves
      .toEqual({ results: [{ id: '1', analysis: validAnalysis }] })
    expect(apiMocks.books.analyzeBatch).toHaveBeenCalledWith(
      1,
      [{ id: '1', sentence: 'Hi', context: 'ctx', type: 'sentence' }],
      'en',
      controller.signal,
    )

    await expect(repo.lookupWord(
      1,
      'Hi',
      controller.signal,
      'en',
    ))
      .resolves
      .toEqual({ transcription: 'haɪ', translation: 'привет', isUserDict: true })
    expect(apiMocks.books.lookupWord).toHaveBeenCalledWith(
      1,
      'Hi',
      controller.signal,
      'en',
    )
  })

  it.each(['account', 'language', 'abort'])('drops an analysis reply after a change of %s', async (change) => {
    const controller = new AbortController()
    offlineMocks.getAnalysis.mockResolvedValueOnce(null)
    apiMocks.books.analyze.mockImplementationOnce(async () => {
      if (change === 'account')
        offlineMocks.getCacheScope.mockReturnValue('u2')

      if (change === 'language')
        offlineMocks.getAppLanguage.mockReturnValue('en')

      if (change === 'abort')
        controller.abort()

      return validAnalysis
    })

    const repo = new DefaultAnalysisRepository()
    await expect(repo.analyze(
      1,
      'Hello',
      'en',
      undefined,
      controller.signal,
    )).rejects.toMatchObject({ name: 'AbortError' })
    expect(offlineMocks.saveAnalysis).not.toHaveBeenCalled()
  })

  it('returns cached offline analysis without calling the API when available', async () => {
    offlineMocks.getAnalysis.mockResolvedValue({ translation: 'привет' })
    const repo = new DefaultAnalysisRepository()

    const result = await repo.analyze(1, 'Hello', 'en')

    expect(offlineMocks.getAnalysis).toHaveBeenCalledWith('Hello', 'en')
    expect(apiMocks.books.analyze).not.toHaveBeenCalled()
    expect(result).toEqual({
      transcription: '',
      translation: 'привет',
      grammarRules: [],
      vocabulary: [],
    })
  })

  it('falls back to API when offline cache lookup fails or misses and saves validated result', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    offlineMocks.getAnalysis.mockRejectedValueOnce(new Error('idb failed'))
    offlineMocks.saveAnalysis.mockRejectedValueOnce(new Error('quota exceeded'))
    apiMocks.books.analyze.mockResolvedValue(validAnalysis)

    const controller = new AbortController()
    const repo = new DefaultAnalysisRepository()
    const result = await repo.analyze(
      2,
      'Hello',
      'en',
      'Context',
      controller.signal,
      'word',
    )

    expect(warnSpy).toHaveBeenCalled()
    expect(apiMocks.books.analyze).toHaveBeenCalledWith(
      2,
      'Hello',
      'en',
      'Context',
      controller.signal,
      'word',
    )
    expect(offlineMocks.saveAnalysis).toHaveBeenCalledWith('Hello', validAnalysis, 'en')
    expect(result).toEqual(validAnalysis)
    warnSpy.mockRestore()
  })

  it('validates book and generic TTS responses via ACL', async () => {
    const controller = new AbortController()
    const payload = { audioBase64: 'QUJD', mimeType: 'audio/mpeg', cache: ttsMetadata }
    apiMocks.books.generateTts.mockResolvedValue(payload)
    apiMocks.tts.generate.mockResolvedValue({ audioBase64: 'REVG' })

    const repo = new DefaultAnalysisRepository()

    await expect(repo.generateTts(
      3,
      'Hello',
      'Kore',
      controller.signal,
      true,
    )).resolves.toEqual(payload)
    expect(apiMocks.books.generateTts).toHaveBeenCalledWith(
      3,
      'Hello',
      'Kore',
      controller.signal,
      true,
    )

    await expect(repo.generateGenericTts(
      'World',
      'Kore',
      controller.signal,
      false,
    )).resolves.toEqual({ audioBase64: 'REVG' })
    expect(apiMocks.tts.generate).toHaveBeenCalledWith(
      'World',
      'Kore',
      controller.signal,
      false,
    )
  })

  it('handles local analysis and TTS cache helper methods', async () => {
    const repo = new DefaultAnalysisRepository()
    const blob = new Blob(['audio'], { type: 'audio/mpeg' })

    offlineMocks.getAnalysis.mockResolvedValueOnce(null)
    await expect(repo.getLocalAnalysis('Missing', 'en')).resolves.toBeNull()

    offlineMocks.getAnalysis.mockResolvedValueOnce({ translation: 'мир' })
    await expect(repo.getLocalAnalysis('World', 'en')).resolves.toEqual({
      transcription: '',
      translation: 'мир',
      grammarRules: [],
      vocabulary: [],
    })

    await repo.saveLocalAnalysis('World', validAnalysis, 'en')
    expect(offlineMocks.saveAnalysis).toHaveBeenCalledWith('World', validAnalysis, 'en')

    offlineMocks.getTtsBlob.mockResolvedValue(blob)
    await expect(repo.getLocalTts('tts-key')).resolves.toBe(blob)
    expect(offlineMocks.getTtsBlob).toHaveBeenCalledWith('tts-key')

    offlineMocks.getTtsMetadata.mockResolvedValue(ttsMetadata)
    await expect(repo.getLocalTtsMetadata('tts-key')).resolves.toEqual(ttsMetadata)
    expect(offlineMocks.getTtsMetadata).toHaveBeenCalledWith('tts-key')

    await repo.saveLocalTts('tts-key', 'QUJD', ttsMetadata)
    expect(offlineMocks.saveTts).toHaveBeenCalledWith('tts-key', 'QUJD', ttsMetadata)
  })

  it('validates bulk local analyses via ACL and skips corrupted entries', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const repo = new DefaultAnalysisRepository()
    offlineMocks.getAnalyses.mockResolvedValueOnce(new Map<string, unknown>([
      ['Valid.', { translation: 'валидно' }],
      ['Corrupted.', null],
    ]))

    const result = await repo.getLocalAnalyses(['Valid.', 'Corrupted.'], 'en')

    expect(offlineMocks.getAnalyses).toHaveBeenCalledWith(['Valid.', 'Corrupted.'], 'en', false)
    expect(result.size).toBe(1)
    expect(result.get('Valid.')).toEqual({
      transcription: '',
      translation: 'валидно',
      grammarRules: [],
      vocabulary: [],
    })
    errorSpy.mockRestore()
  })
})
