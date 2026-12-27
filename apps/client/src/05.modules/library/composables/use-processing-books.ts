import { watch } from 'vue'
import { useLibraryStore } from '../store/library.store'

export function useProcessingBooks() {
  const store = useLibraryStore()
  watch(() => store.books.some(book => book.processStatus === 'processing'), (processing, _, cleanup) => {
    if (!processing)
      return

    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        await store.fetchBooks()
      }
      finally {
        if (!stopped)
          timer = setTimeout(poll, 3000)
      }
    }
    timer = setTimeout(poll, 3000)
    cleanup(() => {
      stopped = true
      clearTimeout(timer)
    })
  }, { immediate: true })
}
