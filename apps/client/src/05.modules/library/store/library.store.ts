import { useBookStore } from '~/03.domain/book'
import { useBookManagementStore } from '~/04.features/manage-book'
import { useCatalogQuery } from '../api/use-catalog-query'
import { useBookUpload } from '../features/upload-book'

export const useLibraryStore = defineStore('library', () => {
  const shelf = useBookStore()
  const management = useBookManagementStore()
  const {
    books,
    booksError,
    currentBookInfo,
    bookInfoError,
    hasLoadedBookInfo,
    isInitialized,
    isDeletingBook,
  } = storeToRefs(shelf)
  const catalog = useCatalogQuery()
  const upload = useBookUpload()
  const isLoading = computed(() => shelf.isLoading || catalog.isPublicLoading.value
    || management.isEditing || upload.isUploadingBook.value
    || management.isCreatingManga || management.isUploadingChapter)

  return {
    books,
    booksError,
    currentBookInfo,
    hasLoadedBookInfo,
    bookInfoError,
    isLoading,
    isInitialized,
    isDeletingBook,
    fetchBooks: shelf.fetchBooks,
    fetchBookInfo: shelf.fetchBookInfo,
    deleteBook: shelf.deleteBook,
    updateBookInfo: management.updateBookInfo,
    updateBookCover: management.updateBookCover,
    analyzeVocabulary: management.analyzeVocabulary,
    createCustomManga: management.createCustomManga,
    uploadMangaChapter: management.uploadMangaChapter,
    ...catalog,
    ...upload,
  }
})
