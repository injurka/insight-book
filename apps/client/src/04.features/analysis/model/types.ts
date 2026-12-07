import type { LlmAnalysisDomain } from '@injurka/insight-book-contracts'

export type WordAnalysisRatingStatus = 'loading' | 'ready' | 'unavailable' | 'error'

export interface WordAnalysisRatingSource {
  userId: number | string
  word: string
  language: string
  targetLanguage: string
  analysis: LlmAnalysisDomain
}
