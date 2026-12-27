import { v4 as uuidv4 } from 'uuid'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { useScopedMutation } from '~/01.shared/composables/use-scoped-mutation'
import { useBookStore } from '~/03.domain/book'
import { useRepos } from '~/03.domain/repositories'

interface MangaDraft {
  title: string
  author: string
  language: string
  requestId: string
}

export function useMangaManagement() {
  const { book } = useRepos()
  const books = useBookStore()
  const { trackEvent } = useTracking()
  const create = useScopedMutation((params: MangaDraft) => book.createCustomManga({ ...params, type: 'manga' }), async (result, params) => {
    trackEvent('custom_manga_created', { language: params.language })
    await books.addBook(result.book)
  })
  const append = useScopedMutation(({ bookId, fd }: { bookId: number, fd: FormData }) => book.appendMangaChapter(bookId, fd), async ({ book }, { bookId }) => {
    await Promise.all([
      books.replaceToc(bookId, book.toc ?? []),
      books.commitBook(bookId, book),
    ])
  })

  async function createCustomManga(
    title: string,
    author: string,
    language: string,
    requestId: string = uuidv4(),
  ) {
    return (await create.mutateAsync({ title, author, language, requestId })).book
  }

  function uploadMangaChapter(
    bookId: number,
    chapterTitle: string,
    files: File[],
    requestId: string = uuidv4(),
  ) {
    const fd = new FormData()
    fd.append('requestId', requestId)
    fd.append('chapterTitle', chapterTitle)
    files.forEach(file => fd.append('files', file))

    return append.mutateAsync({ bookId, fd })
  }

  return { createCustomManga, uploadMangaChapter, isCreatingManga: create.isLoading, isUploadingChapter: append.isLoading }
}
