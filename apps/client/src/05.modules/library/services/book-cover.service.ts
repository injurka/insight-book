import type { Book } from '~/01.shared/types/models'
import { useRepos } from '~/00.plugins/di'

const activeCoverUrls = new Map<number, string>()

export function registerBookCoverUrl(bookId: number, blob: Blob): string {
  const previous = activeCoverUrls.get(bookId)

  if (previous)
    URL.revokeObjectURL(previous)

  const url = URL.createObjectURL(blob)
  activeCoverUrls.set(bookId, url)

  return url
}

export function revokeBookCoverUrl(bookId: number): void {
  const existing = activeCoverUrls.get(bookId)

  if (!existing)
    return

  URL.revokeObjectURL(existing)
  activeCoverUrls.delete(bookId)
}

export function revokeAllBookCoverUrls(): void {
  for (const url of activeCoverUrls.values())
    URL.revokeObjectURL(url)

  activeCoverUrls.clear()
}

export async function attachCachedCovers(booksArr: Book[]): Promise<void> {
  const repos = useRepos()

  for (const book of booksArr) {
    if (!book || !book.coverUrl || book.localCoverUrl)
      continue

    const existingUrl = activeCoverUrls.get(book.id)

    if (existingUrl) {
      book.localCoverUrl = existingUrl
      continue
    }

    try {
      const cached = await repos.book.getLocalCover(book.id)

      if (cached)
        book.localCoverUrl = registerBookCoverUrl(book.id, cached)
    }
    catch { }
  }
}
