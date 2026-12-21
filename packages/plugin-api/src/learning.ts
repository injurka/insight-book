import type { LearningFeed, LearningRecord, ReadingProfile, UserDictItemDomain } from '@injurka/insight-book-contracts'
import type { Component } from 'vue'

export type { LearningFeed, LearningRecord, ReadingProfile, UserDictItemDomain as StudyCard }

export interface LearningBook {
  id: number
  title: string
  language: string
  currentPage: number | null
  totalPages: number
  type?: string
  status?: string
  updatedAt?: string
  progressUpdatedAt?: string | null
  toc?: { title: string, pageNum?: number }[]
}

export interface LearningContext {
  language: string
  book?: LearningBook
  minutes: number
  offline: boolean
  signal: AbortSignal
  topic?: string
  limit?: number
  completed?: readonly string[]
  due?: number
}

export interface LearningTask {
  id: string
  title: string
  category: 'vocabulary' | 'reading' | 'grammar' | 'speaking' | 'review'
  minutes: number
  total: number
  offline: boolean
  priority?: number
  usesAi?: boolean
  itemIds?: readonly string[]
}

export interface LearningProvider {
  getTasks: (context: LearningContext) => Promise<LearningTask[]> | LearningTask[]
  startTask: (id: string, context: LearningContext) => Promise<void> | void
}

export interface LearningProgress {
  provider: string
  task: string
  language: string
  item: string
}

export interface LearningApi {
  scope: () => string | null
  offline: () => boolean
  registerProvider: (provider: LearningProvider) => void
  providers: () => ReadonlyMap<string, LearningProvider>
  report: (task: string, language: string, item: string) => void
  onProgress: (listener: (event: LearningProgress) => void) => () => void
  books: () => Promise<LearningBook[]>
  book: (id: number, signal?: AbortSignal) => Promise<LearningBook | null>
  canRead: (book: LearningBook, page: number) => Promise<boolean>
  feed: (language: string, signal?: AbortSignal) => Promise<LearningFeed>
  vocabulary: (bookId: number, signal?: AbortSignal) => Promise<ReadingProfile>
  load: (signal?: AbortSignal) => Promise<LearningRecord>
  save: (doc: LearningRecord, signal?: AbortSignal) => Promise<LearningRecord & { saved: boolean }>
  openPlugin: (query?: Record<string, string>) => Promise<void>
  openBook: (bookId: number, chapter?: number, limit?: number) => Promise<void>
  openReader: (bookId: number, page: number) => Promise<void>
  quoteDialog: Component
  reviewDialog: Component
  translateWord: (book: LearningBook, word: string, signal: AbortSignal) => Promise<string>
  wordContext: (book: LearningBook, page: number, forms: string[], signal: AbortSignal) => Promise<string>
  addStudyWord: (book: LearningBook, word: string, translation: string, context?: string) => Promise<string>
  lookup: (word: string, element: HTMLElement) => Promise<void>
}
