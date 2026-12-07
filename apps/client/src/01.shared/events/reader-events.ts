import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { useRepos } from '~/00.plugins/di'
import { appEventBus } from '~/01.shared/events/app-event-bus'
import { useReaderStore } from '~/05.modules/reader'

const repos = useRepos()

export function setupReaderEvents() {
  appEventBus.on('DICTIONARY:WORD_SAVED', async (item) => {
    const readerStore = useReaderStore()
    const { currentBook, currentPage, currentPageDictionary } = readerStore

    if (item.contextOnly || !currentBook || !currentPage || item.language !== normalizeLanguageCode(currentBook.language) || !item.word)
      return

    if (item.contextBookId !== currentBook.id && !currentPageDictionary[item.word])
      return

    currentPageDictionary[item.word] = {
      transcription: item.transcription || '',
      translation: item.translation || '',
      isUserDict: true,
    }

    await repos.book.saveLocalPageDictionary(currentBook.id, currentPage.pageNum, currentPageDictionary).catch(() => {})
  })

  appEventBus.on('DICTIONARY:WORD_REMOVED', async ({ word, language }) => {
    const readerStore = useReaderStore()

    if (language === normalizeLanguageCode(readerStore.currentBook?.language) && readerStore.currentPageDictionary[word]) {
      readerStore.currentPageDictionary[word].isUserDict = false

      if (readerStore.currentBook && readerStore.currentPage)
        await repos.book.saveLocalPageDictionary(readerStore.currentBook.id, readerStore.currentPage.pageNum, readerStore.currentPageDictionary)
    }
  })
}
