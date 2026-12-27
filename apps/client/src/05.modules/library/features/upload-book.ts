import type { UploadProgress } from '~/01.shared/types/models'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { useScopedMutation } from '~/01.shared/composables/use-scoped-mutation'
import { useBookStore } from '~/03.domain/book'
import { useRepos } from '~/03.domain/repositories'

interface Upload {
  file: File
  onUploadProgress?: (progress: UploadProgress) => void
}

export function useBookUpload() {
  const { book } = useRepos()
  const { trackEvent } = useTracking()
  const books = useBookStore()
  const upload = useScopedMutation(({ file, onUploadProgress }: Upload) => book.upload(file, onUploadProgress), async (result, { file }) => {
    const format = file.name.split('.').pop()?.toLowerCase() || 'unknown'
    const size = file.size < 1_048_576
      ? { size_kb: Math.max(1, Math.round(file.size / 1024)) }
      : { size_mb: Math.round(file.size / 1_048_576 * 10) / 10 }

    trackEvent('book_uploaded', { format, ...size })
    await books.addBook(result.book)
  })

  async function uploadBook(file: File, onUploadProgress?: Upload['onUploadProgress']) {
    return (await upload.mutateAsync({ file, onUploadProgress })).book
  }

  return { uploadBook, isUploadingBook: upload.isLoading }
}
