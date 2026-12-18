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

export async function attachCachedCover(book: Book): Promise<void> {
  if (!book.coverUrl || book.localCoverUrl)
    return

  const existingUrl = activeCoverUrls.get(book.id)

  if (existingUrl) {
    book.localCoverUrl = existingUrl

    return
  }

  const cached = await useRepos().book.getLocalCover(book.id).catch(() => null)

  if (cached)
    book.localCoverUrl = registerBookCoverUrl(book.id, cached)
}
