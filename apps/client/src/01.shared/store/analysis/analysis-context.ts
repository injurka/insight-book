import type { Book, PageDictEntry, PagePayload } from '~/01.shared/types/models'

export interface ReaderAnalysisContext {
  getCurrentBook: () => Book | null
  getCurrentPage: () => PagePayload | null
  getCurrentPageDictionary: () => Record<string, PageDictEntry>
}

export interface LibraryAnalysisContext {
  getCurrentBookInfo: () => Book | null
}

let readerContext: ReaderAnalysisContext | null = null
let libraryContext: LibraryAnalysisContext | null = null

/**
 * Registers read-only reading state accessors owned by `05.modules/reader`
 * so `01.shared/store/analysis` never imports upward from `05.modules`.
 */
export function registerReaderAnalysisContext(ctx: ReaderAnalysisContext): void {
  readerContext = ctx
}

/**
 * Registers read-only book info accessor owned by `05.modules/library`
 * so `01.shared/store/analysis` never imports upward from `05.modules`.
 */
export function registerLibraryAnalysisContext(ctx: LibraryAnalysisContext): void {
  libraryContext = ctx
}

export function resetAnalysisContext(): void {
  readerContext = null
  libraryContext = null
}

export function getAnalysisReaderContext(): ReaderAnalysisContext | null {
  return readerContext
}

export function getAnalysisLibraryContext(): LibraryAnalysisContext | null {
  return libraryContext
}
