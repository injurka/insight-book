import type { BookMetadataSuggestion } from '@injurka/insight-book-contracts'
import type { Book } from '~/01.shared/types/models'

type LibraryEntry = Pick<Book, 'id' | 'series' | 'author' | 'seriesNumber' | 'title' | 'collection'>
export type Suggestions = BookMetadataSuggestion & { collection?: string }

function normalize(value?: string | null) {
  return value?.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]+/gu, '') ?? ''
}

function sameSeries(draft: Partial<Book>, entry: LibraryEntry) {
  const name = normalize(draft.series)
  const author = normalize(draft.author)

  return !!name && draft.id !== entry.id && name === normalize(entry.series)
    && (!author || !entry.author || author === normalize(entry.author))
}

export function matchMetadata(book: Partial<Book>, suggestions: BookMetadataSuggestion, library: LibraryEntry[]) {
  const result: Suggestions = { ...suggestions }
  const draft = { ...book, ...result }
  const matches = library.filter(entry => sameSeries(draft, entry))

  if (matches[0]?.series && result.series)
    result.series = matches[0].series

  const collections = new Set(matches.map(entry => entry.collection).filter(Boolean))

  if (!book.collection && collections.size === 1)
    result.collection = [...collections][0]!

  return result
}

export function existingVolume(book: Partial<Book>, library: LibraryEntry[]) {
  if (!book.seriesNumber)
    return

  return library.find(entry => sameSeries(book, entry) && entry.seriesNumber === Number(book.seriesNumber))
}
