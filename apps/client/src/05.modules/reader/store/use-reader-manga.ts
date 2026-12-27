import type { PagePayload } from '~/01.shared/types/models'
import { ref } from 'vue'
import { decodeMangaImage } from '~/01.shared/lib/manga-image'
import { useNetworkStore } from '~/03.domain/network'
import { useReadingStore } from '~/03.domain/reading'
import { useRepos } from '~/03.domain/repositories'

export function useReaderManga() {
  const repos = useRepos()
  const { currentBook, currentPage, currentPageDictionary } = storeToRefs(useReadingStore())
  const mangaOcrState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
  let activeMangaBlobUrl: string | null = null

  function revokeActiveMangaBlobUrl() {
    if (activeMangaBlobUrl) {
      URL.revokeObjectURL(activeMangaBlobUrl)
      activeMangaBlobUrl = null
    }
  }

  async function resolveMangaImage(page: PagePayload, signal: AbortSignal) {
    if (!page.imageUrl)
      throw new Error('Missing manga image')

    const { bookId, pageNum } = page
    const cached = await repos.book.getLocalImage(bookId, pageNum).catch(() => null)

    if (cached) {
      try {
        return await decodeMangaImage(cached, signal)
      }
      catch {
        signal.throwIfAborted()
        await repos.book.discardImage(bookId, pageNum).catch(() => {})
      }
    }

    signal.throwIfAborted()

    if (useNetworkStore().effectiveOffline)
      throw new Error('Image is not available offline')

    const blob = await repos.book.fetchImageBlob(page.imageUrl, { signal })
    const url = await decodeMangaImage(blob, signal)
    void repos.book.saveLocalImage(bookId, pageNum, blob).catch(() => {})

    return url
  }

  function setImage(url?: string) {
    revokeActiveMangaBlobUrl()
    activeMangaBlobUrl = url ?? null
  }

  function mangaContext(signal: AbortSignal) {
    const page = currentPage.value
    const book = currentBook.value

    if (!book || page?.type !== 'manga' || page.bookId !== book.id || signal.aborted || mangaOcrState.value === 'loading')
      return

    return { page, book }
  }

  async function recognizePage(signal: AbortSignal, refresh: boolean) {
    const context = mangaContext(signal)

    if (!context)
      return

    const { book, page } = context
    mangaOcrState.value = 'loading'

    try {
      const result = !refresh && page.ocrVersion && page.ocrBlocks ? page : await repos.book.getMangaOcr(page, signal, refresh)

      if (signal.aborted || currentPage.value !== page)
        return

      if (refresh)
        currentPageDictionary.value = {}

      currentPage.value = { ...result, localImageUrl: page.localImageUrl }
      mangaOcrState.value = 'ready'

      return { book, page: result }
    }
    catch {
      if (!signal.aborted)
        mangaOcrState.value = 'error'
    }
  }

  return { mangaOcrState, recognizePage, setImage, resolveMangaImage }
}
