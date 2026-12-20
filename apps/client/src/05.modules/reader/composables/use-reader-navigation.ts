import { useRoute, useRouter } from 'vue-router'
import { useReaderStore } from '../store/reader.store'

export function useReaderNavigation(setScrollIntent: (bookId: number, pageNum: number, position: 'top' | 'bottom') => void) {
  const readerStore = useReaderStore()
  const router = useRouter()
  const route = useRoute()

  function isCurrentPage(bookId: number, pageNum: number) {
    return readerStore.currentPage?.bookId === bookId && readerStore.currentPage.pageNum === pageNum && Number(route.query.bookId) === bookId
  }

  async function navigate(pageNum: number, position: 'top' | 'bottom') {
    const book = readerStore.currentBook

    if (!book || readerStore.isPageLoading || !Number.isInteger(pageNum) || pageNum < 1 || pageNum > book.totalPages)
      return

    readerStore.tocOpen = false

    try {
      setScrollIntent(book.id, pageNum, position)
      await readerStore.loadPage(book.id, pageNum)

      if (isCurrentPage(book.id, pageNum))
        await router.replace({ query: { ...route.query, page: pageNum } })
    }
    catch {
      // The store keeps the last committed page and exposes a retry action.
    }
  }

  function prevPage() {
    return navigate((readerStore.currentBook?.currentPage || 1) - 1, 'bottom')
  }

  function nextPage() {
    return navigate((readerStore.currentBook?.currentPage || 1) + 1, 'top')
  }

  function goToPage(pageNum?: number) {
    if (pageNum)
      return navigate(pageNum, 'top')
  }

  return { prevPage, nextPage, goToPage }
}
