import type { LlmAnalysis } from '~/01.shared/types/models'

export interface AnalysisSource {
  bookId: number
  language: string
}

export interface WordPopoverData {
  word: string
  pos: string
  transcription: string
  translation: string
  targetRect: DOMRect
  target?: HTMLElement
  isLoading: boolean
  aiData?: LlmAnalysis
  analysisLanguages?: { language: string, targetLanguage: string }
  contextSentence?: string
  contextBookId?: number
  source?: AnalysisSource
  isSaved: boolean
}

export interface AnalysisHistoryItem {
  sentence: string
  analysis: LlmAnalysis
  timestamp: number
}

export interface SentenceAnalysisRequest extends AnalysisSource {
  sentence: string
  context?: string
}

export interface SelectionTooltipData {
  text: string
  targetRect: DOMRect
}

export interface GrammarPopoverData {
  pattern: string
  explanation: string
  example: string
  target: HTMLElement
}
