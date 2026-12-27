import type { SyncNotificationPhase } from '../model/sync-notifications'
import type { Repositories } from '~/03.domain/repositories'

export function createSyncProgress() {
  return {
    bookId: 0,
    selectedPages: undefined as number[] | undefined,
    analysisFailed: [] as number[],
    audioFailed: [] as number[],
    missing: [] as number[],
    unrecognized: [] as number[],
    pagesTotal: 0,
    pagesDone: 0,
    sentencesTotal: 0,
    sentencesDone: 0,
    sentencesFromCache: 0,
    wordsTotal: 0,
    wordsDone: 0,
    wordsFromCache: 0,
    ttsTotal: 0,
    ttsDone: 0,
    ttsFromCache: 0,
    totalPreloadedCache: 0,
    currentTask: '',
  }
}

export function defaultSyncOptions() {
  return {
    cachePages: true,
    cacheOcr: false,
    analyzeSentences: false,
    analyzeWords: false,
    ttsSentences: false,
    ttsWords: false,
  }
}

export type SyncOptions = ReturnType<typeof defaultSyncOptions>
export type CoverHandler = (bookId: number, blob: Blob) => void

export interface SyncBook {
  type?: string
  id: number
  language: string
  totalPages: number
  coverUrl: string | null
  localCoverUrl?: string | null
}

export interface BookSyncOptions {
  selectedPages?: number[]
  cacheOcr?: boolean
  retryPages?: number[]
  cachePages: boolean
  analyzeSentences: boolean
  analyzeWords?: boolean
  ttsSentences?: boolean
  ttsWords?: boolean
}

export interface AnalysisContext {
  repos: Pick<Repositories, 'analysis' | 'book'>
  voice: string
  onCover?: CoverHandler
  progress: ReturnType<typeof createSyncProgress>
  activity: { phase: SyncNotificationPhase, currentPage: number }
  retryPages?: number[]
  bookId: number
  language: string
  targetLanguage: string
  totalPages: number
  signal: AbortSignal
  batchSize: number
  concurrencyLimit: number
}

export function isTokenLimitError(e: unknown): boolean {
  if (!e || typeof e !== 'object')
    return false

  const err = e as { code?: string, status?: number, message?: string }

  return (
    err.code === 'TOKEN_LIMIT_EXCEEDED'
    || err.status === 403
    || (typeof err.message === 'string' && (
      err.message.includes('TOKEN_LIMIT_EXCEEDED')
      || err.message.toLowerCase().includes('token limit')
      || err.message.toLowerCase().includes('лимит')
    ))
  )
}

function uniqueSyncPages(pages: number[] | undefined, isValid: (page: number) => boolean) {
  return pages && [...new Set(pages)].filter(isValid)
}

export function resolveSyncPages(book: SyncBook, options: BookSyncOptions) {
  const validPage = (page: number) => Number.isInteger(page) && page > 0 && page <= book.totalPages
  const selectedPages = uniqueSyncPages(options.selectedPages, validPage)?.sort((a, b) => a - b)
  const allowed = selectedPages && new Set(selectedPages)
  const retryPages = uniqueSyncPages(options.retryPages, validPage)?.filter(num => allowed?.has(num) ?? true)
  const pagesTotal = retryPages?.length ?? selectedPages?.length ?? book.totalPages

  if (pagesTotal)
    return { selectedPages, retryPages, pagesTotal }
}

export function resolveSyncOptions(book: SyncBook, options: BookSyncOptions) {
  return {
    cachePages: options.cachePages,
    cacheOcr: book.type === 'manga' && !!options.cacheOcr,
    analyzeSentences: options.analyzeSentences,
    analyzeWords: !!options.analyzeWords,
    ttsSentences: !!options.ttsSentences,
    ttsWords: !!options.ttsWords,
  }
}
