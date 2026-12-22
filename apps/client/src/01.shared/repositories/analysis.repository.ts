import type { WordAnalysisFeedbackReason, WordAnalysisFeedbackState, WordAnalysisFeedbackTarget, WordAnalysisVote } from '@injurka/insight-book-contracts'
import type { SentenceAnalysisRefreshOptions } from '~/01.shared/services/api.service'
import type { LlmAnalysis } from '~/01.shared/types/models'
import type { TtsCacheMetadata, TtsResult } from '~/01.shared/types/schemas/tts.schema'
import { serializeWordAnalysis, WordAnalysisFeedbackStateSchema } from '@injurka/insight-book-contracts'
import { z } from 'zod'
import { applyAcl } from '~/01.shared/lib/acl'
import { api } from '~/01.shared/services/api.service'
import { offlineService } from '~/01.shared/services/offline.service'
import { LlmAnalysisSchema } from '~/01.shared/types/schemas/analysis.schema'
import { TtsResultSchema } from '~/01.shared/types/schemas/tts.schema'
import { analyzeWithChatGPT, chatgpt } from './chatgpt'

const SentenceCacheResultsSchema = z.object({
  results: z.array(z.object({
    sentence: z.string(),
    analysis: LlmAnalysisSchema,
  })).default([]),
})

const AnalyzeBatchResponseSchema = z.object({
  results: z.array(z.object({
    id: z.string(),
    analysis: LlmAnalysisSchema,
  })).default([]),
})

const LookupWordResponseSchema = z.object({
  transcription: z.string().nullish().transform(value => value ?? ''),
  translation: z.string().nullish().transform(value => value ?? ''),
  isUserDict: z.boolean().optional(),
})

export interface IAnalysisRepository {
  chatgpt: typeof chatgpt
  getAllCacheAll: (bookId: number, targetLang?: string) => Promise<{ results: { sentence: string, analysis: LlmAnalysis }[] }>
  checkCache: (bookId: number, items: { text: string, type: 'sentence' | 'word' }[], language: string, signal?: AbortSignal) => Promise<{ results: { sentence: string, analysis: LlmAnalysis }[] }>
  analyzeBatch: (bookId: number, items: { id: string, sentence: string, context?: string, type: 'sentence' | 'word' }[], language: string, signal?: AbortSignal) => Promise<{ results: { id: string, analysis: LlmAnalysis }[] }>
  analyze: (bookId: number, text: string, language: string, context?: string, signal?: AbortSignal, type?: 'sentence' | 'word') => Promise<LlmAnalysis>
  refreshSentenceAnalysis: (bookId: number, text: string, language: string, context: string | undefined, signal: AbortSignal, options: SentenceAnalysisRefreshOptions) => Promise<LlmAnalysis>
  regenerateWordAnalysis: (word: string, language: string, targetLanguage: string) => Promise<LlmAnalysis>
  getWordAnalysisVote: (target: Omit<WordAnalysisFeedbackTarget, 'revision'>, analysis: LlmAnalysis, signal: AbortSignal) => Promise<{ target: WordAnalysisFeedbackTarget, state: WordAnalysisFeedbackState }>
  setWordAnalysisVote: (target: WordAnalysisFeedbackTarget, vote: WordAnalysisVote | null) => Promise<WordAnalysisFeedbackState>
  setWordAnalysisReason: (target: WordAnalysisFeedbackTarget, reason: WordAnalysisFeedbackReason | null) => Promise<WordAnalysisFeedbackState>
  lookupWord: (bookId: number, word: string, signal?: AbortSignal, language?: string) => Promise<{ transcription: string, translation: string, isUserDict?: boolean }>
  generateTts: (bookId: number, text: string, voice: string, signal?: AbortSignal, forceCacheBypass?: boolean) => Promise<TtsResult>
  generateGenericTts: (text: string, voice: string, signal?: AbortSignal, forceCacheBypass?: boolean) => Promise<TtsResult>

  // Local Cache Methods
  getLocalAnalysis: (text: string, language?: string) => Promise<LlmAnalysis | null | undefined>
  getLocalAnalyses: (texts: string[], language?: string, persistedOnly?: boolean) => Promise<Map<string, LlmAnalysis>>
  saveLocalAnalyses: (items: { sentence: string, analysis: LlmAnalysis }[], language: string, targetLanguage: string) => Promise<boolean>
  saveLocalAnalysis: (text: string, analysis: LlmAnalysis, language?: string) => Promise<boolean>
  getLocalTts: (cacheKey: string) => Promise<Blob | null | undefined>
  getLocalTtsMetadata: (cacheKey: string) => Promise<TtsCacheMetadata | null>
  saveLocalTts: (cacheKey: string, audioBase64: string, metadata?: TtsCacheMetadata) => Promise<boolean>
}

export class DefaultAnalysisRepository implements IAnalysisRepository {
  readonly chatgpt = chatgpt

  async getAllCacheAll(bookId: number, targetLang?: string) {
    const raw = await api.books.getAllCacheAll(bookId, targetLang)

    return applyAcl(SentenceCacheResultsSchema, raw, `analysis.getAllCacheAll(${bookId})`)
  }

  async checkCache(
    bookId: number,
    items: { text: string, type: 'sentence' | 'word' }[],
    language: string,
    signal?: AbortSignal,
  ): Promise<{ results: { sentence: string, analysis: LlmAnalysis }[] }> {
    try {
      const raw = await api.books.checkCache(
        bookId,
        items,
        language,
        signal,
      )

      return applyAcl(SentenceCacheResultsSchema, raw, `analysis.checkCache(${bookId})`)
    }
    catch (error) {
      if (items.length < 2 || (error as { status?: number })?.status !== 413)
        throw error

      const middle = Math.floor(items.length / 2)
      const first = await this.checkCache(
        bookId,
        items.slice(0, middle),
        language,
        signal,
      )
      const second = await this.checkCache(
        bookId,
        items.slice(middle),
        language,
        signal,
      )

      return { results: [...first.results, ...second.results] }
    }
  }

  async analyzeBatch(
    bookId: number,
    items: { id: string, sentence: string, context?: string, type: 'sentence' | 'word' }[],
    language: string,
    signal?: AbortSignal,
  ) {
    const raw = await api.books.analyzeBatch(
      bookId,
      items,
      language,
      signal,
    )

    return applyAcl(AnalyzeBatchResponseSchema, raw, `analysis.analyzeBatch(${bookId})`)
  }

  async analyze(
    bookId: number,
    text: string,
    language: string,
    context?: string,
    signal?: AbortSignal,
    type: 'sentence' | 'word' = 'sentence',
  ): Promise<LlmAnalysis> {
    try {
      // Source language is part of the offline cache identity. Omitting it
      // lets the same text in another language reuse the wrong translation.
      const cached = await offlineService.getAnalysis(text, language)

      if (cached)
        return applyAcl(LlmAnalysisSchema, cached, 'analysis.analyze() [offline]')
    }
    catch (e) {
      console.warn('Failed to retrieve from local cache:', e)
    }

    const personal = await analyzeWithChatGPT(
      type,
      text,
      language,
      context,
      signal,
    )

    if (personal)
      return personal

    const res = await api.books.analyze(
      bookId,
      text,
      language,
      context,
      signal,
      type,
    )
    const data = applyAcl(LlmAnalysisSchema, res, 'analysis.analyze()')
    await offlineService.saveAnalysis(text, data, language).catch(() => { })

    return data
  }

  async refreshSentenceAnalysis(
    bookId: number,
    text: string,
    language: string,
    context: string | undefined,
    signal: AbortSignal,
    options: SentenceAnalysisRefreshOptions,
  ): Promise<LlmAnalysis> {
    const scope = offlineService.getCacheScope()
    const raw = await api.books.analyze(
      bookId,
      text,
      language,
      context,
      signal,
      'sentence',
      options,
    )
    const analysis = applyAcl(LlmAnalysisSchema, raw, 'analysis.refreshSentenceAnalysis()')

    if (!signal.aborted && scope === offlineService.getCacheScope()) {
      await offlineService.saveAnalysis(
        text,
        analysis,
        language,
        options.targetLanguage,
      ).catch(() => {})
    }

    return analysis
  }

  async regenerateWordAnalysis(word: string, language: string, targetLanguage: string): Promise<LlmAnalysis> {
    const scope = offlineService.getCacheScope()
    const raw = await api.llm.regenerateWordAnalysis(word, language, targetLanguage)
    const analysis = applyAcl(LlmAnalysisSchema, raw, 'analysis.regenerateWordAnalysis()')

    if (scope === offlineService.getCacheScope()) {
      await offlineService.saveAnalysis(
        word,
        analysis,
        language,
        targetLanguage,
      ).catch(() => {})
    }

    return analysis
  }

  async getWordAnalysisVote(languagesAndWord: Omit<WordAnalysisFeedbackTarget, 'revision'>, analysis: LlmAnalysis, signal: AbortSignal) {
    const bytes = new TextEncoder().encode(serializeWordAnalysis(analysis))
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    const revision = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
    const target = { ...languagesAndWord, revision }
    const response = await api.llm.getWordAnalysisVote(target, signal)

    return { target, state: applyAcl(WordAnalysisFeedbackStateSchema, response, 'analysis.getWordAnalysisVote()') }
  }

  async setWordAnalysisVote(target: WordAnalysisFeedbackTarget, vote: WordAnalysisVote | null) {
    const response = await api.llm.setWordAnalysisVote(target, vote)

    return applyAcl(WordAnalysisFeedbackStateSchema, response, 'analysis.setWordAnalysisVote()')
  }

  async setWordAnalysisReason(target: WordAnalysisFeedbackTarget, reason: WordAnalysisFeedbackReason | null) {
    const response = await api.llm.setWordAnalysisReason(target, reason)

    return applyAcl(WordAnalysisFeedbackStateSchema, response, 'analysis.setWordAnalysisReason()')
  }

  async lookupWord(
    bookId: number,
    word: string,
    signal?: AbortSignal,
    language?: string,
  ) {
    const raw = await api.books.lookupWord(
      bookId,
      word,
      signal,
      language,
    )

    const entry = applyAcl(LookupWordResponseSchema, raw, `analysis.lookupWord(${word})`)

    return { ...entry, isUserDict: !bookId || entry.isUserDict }
  }

  async generateTts(
    bookId: number,
    text: string,
    voice: string,
    signal?: AbortSignal,
    forceCacheBypass?: boolean,
  ) {
    const response = await api.books.generateTts(
      bookId,
      text,
      voice,
      signal,
      forceCacheBypass,
    )

    return applyAcl(TtsResultSchema, response, 'analysis.generateTts()')
  }

  async generateGenericTts(
    text: string,
    voice: string,
    signal?: AbortSignal,
    forceCacheBypass?: boolean,
  ) {
    const response = await api.tts.generate(
      text,
      voice,
      signal,
      forceCacheBypass,
    )

    return applyAcl(TtsResultSchema, response, 'analysis.generateTts()')
  }

  async getLocalAnalysis(text: string, language?: string) {
    const cached = await offlineService.getAnalysis(text, language)

    if (!cached)
      return cached

    return applyAcl(LlmAnalysisSchema, cached, 'analysis.getLocalAnalysis()')
  }

  async getLocalAnalyses(texts: string[], language?: string, persistedOnly = false): Promise<Map<string, LlmAnalysis>> {
    const rawMap = await offlineService.getAnalyses(texts, language, persistedOnly)
    const validated = new Map<string, LlmAnalysis>()

    for (const [text, raw] of rawMap) {
      try {
        validated.set(text, applyAcl(LlmAnalysisSchema, raw, 'analysis.getLocalAnalyses()'))
      }
      catch {
        // Skip individual corrupted cache entries without failing page hydration.
      }
    }

    return validated
  }

  async saveLocalAnalyses(items: { sentence: string, analysis: LlmAnalysis }[], language: string, targetLanguage: string) {
    return offlineService.saveAnalyses(items, language, targetLanguage)
  }

  async saveLocalAnalysis(text: string, analysis: LlmAnalysis, language?: string) {
    return offlineService.saveAnalysis(text, analysis, language)
  }

  async getLocalTts(cacheKey: string) {
    return offlineService.getTtsBlob(cacheKey)
  }

  async getLocalTtsMetadata(cacheKey: string) {
    return offlineService.getTtsMetadata(cacheKey)
  }

  async saveLocalTts(cacheKey: string, audioBase64: string, metadata?: TtsCacheMetadata) {
    return offlineService.saveTts(cacheKey, audioBase64, metadata)
  }
}

export const analysisRepository: IAnalysisRepository = new DefaultAnalysisRepository()
