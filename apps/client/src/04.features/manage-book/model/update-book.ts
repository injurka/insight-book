import type { UpdateStatsDto } from '@injurka/insight-book-contracts'
import type { Book, BookUpdate } from '~/01.shared/types/models'
import { useScopedMutation } from '~/01.shared/composables/use-scoped-mutation'
import { revokeBookCoverUrl, useBookStore } from '~/03.domain/book'
import { useRepos } from '~/03.domain/repositories'

function changesOcr(previous: Book | undefined, patch: Partial<Book>) {
  return previous?.type === 'manga' && (
    (patch.language !== undefined && patch.language !== previous.language)
    || (patch.textDirection !== undefined && patch.textDirection !== previous.textDirection)
  )
}

export function useBookEditing() {
  const { book } = useRepos()
  const books = useBookStore()

  const info = useScopedMutation(({ id, data }: { id: number, data: BookUpdate }) => book.updateInfo(id, data), async (_, { id, data: { expected: _expected, ...data } }, isCurrent) => {
    const invalidate = changesOcr(books.findBook(id), data)

    if (invalidate)
      await book.invalidateMangaOcr(id).catch(() => {})

    if (isCurrent())
      await books.commitBook(id, invalidate ? { ...data, analyzedPages: 0 } : data)
  })
  const cover = useScopedMutation(({ id, file }: { id: number, file: File }) => book.updateCover(id, file), async ({ coverUrl }, { id }) => {
    revokeBookCoverUrl(id)
    await books.commitBook(id, { coverUrl, localCoverUrl: undefined })
  })
  const stats = useScopedMutation(({ id, data }: { id: number, data: UpdateStatsDto }) => book.updateStats(id, data), ({ stats }, { id }) => books.commitBook(id, { stats }))

  return {
    updateBookInfo: (id: number, data: BookUpdate) => info.mutateAsync({ id, data }),
    updateBookCover: (id: number, file: File) => cover.mutateAsync({ id, file }),
    updateBookStats: (id: number, data: UpdateStatsDto) => stats.mutateAsync({ id, data }),
    isEditing: computed(() => info.isLoading.value || cover.isLoading.value || stats.isLoading.value),
  }
}
