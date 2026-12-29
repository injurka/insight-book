import type { WordAnalysisFeedbackReason, WordAnalysisFeedbackState, WordAnalysisFeedbackTarget, WordAnalysisVote } from '@injurka/insight-book-contracts'
import type { LlmAnalysis } from '~/01.shared/types/models'
import type { SentenceAnalysisRefreshOptions } from '~/01.shared/types/requests'
import type { TtsCacheMetadata, TtsResult } from '~/01.shared/types/schemas/tts.schema'

export interface IAnalysisRepository {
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

  /** Local Cache Methods */
  getLocalAnalysis: (text: string, language?: string) => Promise<LlmAnalysis | null | undefined>
  getLocalAnalyses: (texts: string[], language?: string, persistedOnly?: boolean) => Promise<Map<string, LlmAnalysis>>
  saveLocalAnalyses: (items: { sentence: string, analysis: LlmAnalysis }[], language: string, targetLanguage: string) => Promise<boolean>
  saveLocalAnalysis: (text: string, analysis: LlmAnalysis, language?: string) => Promise<boolean>
  getLocalTts: (cacheKey: string) => Promise<Blob | null | undefined>
  getLocalTtsMetadata: (cacheKey: string) => Promise<TtsCacheMetadata | null>
  saveLocalTts: (cacheKey: string, audioBase64: string, metadata?: TtsCacheMetadata) => Promise<boolean>
}
