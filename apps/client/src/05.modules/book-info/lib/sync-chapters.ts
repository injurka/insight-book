import type { BookSyncOptions } from '../services/book-sync-model'
import type { Book } from '~/01.shared/types/models'

export interface SyncChapter {
  title: string
  first: number
  last: number
  imageBytes?: number
}

function isChapterStart(page: number | undefined, total: number): page is number {
  return page !== undefined && Number.isInteger(page) && page >= 1 && page <= total
}

export function syncChapters(book: Pick<Book, 'toc' | 'totalPages'>): SyncChapter[] {
  const starts = new Map<number, SyncChapter>()

  if (book.totalPages < 1)
    return []

  for (const { pageNum, title, imageBytes } of book.toc ?? []) {
    if (!isChapterStart(pageNum, book.totalPages) || starts.has(pageNum))
      continue

    starts.set(pageNum, { title, first: pageNum, last: book.totalPages, imageBytes })
  }

  if (!starts.has(1))
    starts.set(1, { title: '', first: 1, last: book.totalPages })

  const chapters = [...starts.values()].sort((a, b) => a.first - b.first)

  for (let i = 1; i < chapters.length; i++)
    chapters[i - 1].last = chapters[i].first - 1

  return chapters
}

export function chapterPages(chapters: SyncChapter[]) {
  return chapters.flatMap(({ first, last }) => Array.from({ length: last - first + 1 }, (_, index) => first + index))
}

function estimateText(book: Pick<Book, 'stats' | 'totalPages'>, manga: boolean, fraction: number) {
  const chars = Math.ceil((book.stats?.totalChars || book.totalPages * (manga ? 180 : 1800)) * fraction)
  const sentences = Math.ceil((book.stats?.totalSentences || book.totalPages * (manga ? 8 : 20)) * fraction)
  const words = Math.ceil((book.stats?.totalWords || book.totalPages * (manga ? 25 : 180)) * fraction)

  return { chars, sentences, words }
}

function estimateContent(
  chapters: SyncChapter[],
  options: BookSyncOptions,
  manga: boolean,
  chars: number,
) {
  if (!options.cachePages)
    return 0

  if (!manga)
    return chars * 4

  // Older uploads lack file lengths. Fall back to 512 KiB per scan.
  return chapters.reduce((sum, ch) => sum + (ch.imageBytes ?? (ch.last - ch.first + 1) * 512 * 1024), 0)
}

/** Cold-cache planning estimates. No image, OCR or AI requests are made for the preview. */
export function estimateSync(book: Pick<Book, 'type' | 'stats' | 'totalPages'>, chapters: SyncChapter[], options: BookSyncOptions) {
  const manga = book.type === 'manga'
  const pages = chapters.reduce((n, chapter) => n + chapter.last - chapter.first + 1, 0)
  const fraction = pages / Math.max(1, book.totalPages)
  const { chars, sentences, words } = estimateText(book, manga, fraction)
  const analyses = (options.analyzeSentences ? sentences : 0) + (options.analyzeWords ? words : 0)
  const voicedChars = (options.ttsSentences ? chars : 0) + (options.ttsWords ? words * 5 : 0)
  const ocrPages = manga && (options.cacheOcr || analyses || voicedChars) ? pages : 0

  const content = estimateContent(
    chapters,
    options,
    manga,
    chars,
  )
  // Approximate storage for page metadata, tokenized text, JSON analyses and compressed audio.
  const bytes = content + pages * 512 + ocrPages * 4096 + analyses * 2048 + voicedChars * 800
  // OCR and analysis vary by model. TTS uses the server rate of 20 tokens per character.
  const tokens = ocrPages * 1500 + analyses * 500 + voicedChars * 20

  return { pages, bytes, tokens }
}

export function formatSyncSize(bytes: number, locale: string) {
  const power = bytes < 1024 ? 0 : Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)))
  const unit = ['byte', 'kilobyte', 'megabyte', 'gigabyte'][power]

  return new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: 1 }).format(bytes / 1024 ** power)
}
