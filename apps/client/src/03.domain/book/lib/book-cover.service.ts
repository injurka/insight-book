import type { Book } from '~/01.shared/types/models'
import { useRepos } from '~/03.domain/repositories'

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

export async function attachCachedCover(book: Book, repository = useRepos().book, isCurrent: () => boolean = () => true): Promise<void> {
  if (!book.coverUrl || book.localCoverUrl)
    return

  const existingUrl = activeCoverUrls.get(book.id)

  if (existingUrl) {
    book.localCoverUrl = existingUrl

    return
  }

  const cached = await repository.getLocalCover(book.id).catch(() => null)

  if (cached && isCurrent())
    book.localCoverUrl = registerBookCoverUrl(book.id, cached)
}
