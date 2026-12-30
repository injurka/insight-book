import type { BookMetadataSuggestion, BookSentenceCoverage, UpdateStatsDto } from '@injurka/insight-book-contracts'
import type { Book, BookStats, BookUpdate, PageDictEntry, PagePayload, TocItem, UploadProgress } from '~/01.shared/types/models'
import type { MangaCacheRequirements } from '~/01.shared/types/models/cache'
import type { ApiRequestOptions } from '~/01.shared/types/requests'

export interface BookShelf {
  queueProgress: (id: number, page: number) => Promise<void>
  flushProgress: () => Promise<void>
  list: (signal?: AbortSignal) => Promise<Book[]>
  getPublic: (query: string, options?: ApiRequestOptions) => Promise<{ data: Book[], languages?: string[], total: number, page: number, limit: number }>
  getInfo: (id: number, options?: ApiRequestOptions) => Promise<Book | null>
  getSentenceCoverage: (id: number, signal?: AbortSignal) => Promise<BookSentenceCoverage>
  startReading: (id: number) => Promise<{ success: boolean }>
  suggestMetadata: (id: number) => Promise<BookMetadataSuggestion>
  updateInfo: (id: number, data: BookUpdate) => Promise<{ success: boolean }>
  analyzeBook: (id: number) => Promise<{ success: boolean, stats: Book['stats'] }>
  analyzeVocabulary: (id: number) => Promise<{ success: boolean, lexicalStats: Pick<BookStats, 'posDistribution' | 'topWords' | 'lexicalDiversity' | 'totalWords' | 'totalSentences'> }>
  updateCover: (id: number, file: File) => Promise<{ success: boolean, coverUrl: string }>
  updateStats: (id: number, data: UpdateStatsDto) => Promise<{ success: boolean, stats: BookStats }>
  upload: (file: File, onUploadProgress?: (progress: UploadProgress) => void) => Promise<{ success: boolean, book: Book }>
  createCustomManga: (params: { title: string, author?: string | null, language: string, type: string, requestId?: string }) => Promise<{ success: boolean, book: Book }>
  appendMangaChapter: (bookId: number, fd: FormData) => Promise<{ success: boolean, book: Book }>
  delete: (id: number) => Promise<{ success: boolean }>

  patchLocalBook: (id: number, patch: Partial<Book>) => Promise<void>
}

export interface BookPages {
  saveLocalPage: (id: number, num: number, data: PagePayload) => Promise<void>
  saveLocalToc: (bookId: number, toc: TocItem[]) => Promise<void>
  getToc: (id: number, signal?: AbortSignal) => Promise<TocItem[]>
  getPage: (id: number, num: number, isSync?: boolean, options?: ApiRequestOptions & { requireSavedPage?: boolean }) => Promise<PagePayload | null>
  missingBookPages: (id: number, total: number, pages?: number[]) => Promise<number[]>
  checkMangaCache: (id: number, total: number, requirements: MangaCacheRequirements) => Promise<{ missing: number[], unrecognized: number[] }>
  getMangaOcr: (page: PagePayload, signal: AbortSignal, refresh?: boolean) => Promise<PagePayload>
  confirmMangaRead: (id: number, page: number) => Promise<void>
  getPageDict: (id: number, num: number, signal?: AbortSignal) => Promise<Record<string, PageDictEntry>>
  saveLocalPageDictionary: (id: number, num: number, data: Record<string, PageDictEntry>) => Promise<void>
  invalidateMangaOcr: (bookId: number) => Promise<void>
}

export interface BookMedia {
  discardImage: (bookId: number, pageNum: number) => Promise<void>
  getLocalImage: (bookId: number, pageNum: number) => Promise<Blob | null | undefined>
  fetchImageBlob: (url: string, options?: ApiRequestOptions) => Promise<Blob>
  saveLocalImage: (bookId: number, pageNum: number, blob: Blob) => Promise<void>
  getLocalCovers: (bookIds: number[]) => Promise<Map<number, Blob>>
  getLocalCover: (bookId: number) => Promise<Blob | null | undefined>
  saveLocalCover: (bookId: number, blob: Blob) => Promise<void>
}

export type IBookRepository = BookShelf & BookPages & BookMedia
