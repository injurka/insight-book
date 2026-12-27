import { appEventBus } from '~/01.shared/events/app-event-bus'
import { useReadingStore } from '~/03.domain/reading'

export function setupReaderEvents(signal: AbortSignal) {
  const reading = useReadingStore()

  appEventBus.on('DICTIONARY:WORD_SAVED', async (item) => {
    if (item.contextOnly || !item.word || !item.language)
      return

    if (item.contextBookId !== reading.currentBook?.id && !reading.currentPageDictionary[item.word])
      return

    await reading.updateDictionaryEntry(item.word, item.language, {
      transcription: item.transcription || '',
      translation: item.translation || '',
      isUserDict: true,
    })
  }, signal)

  appEventBus.on('DICTIONARY:WORD_REMOVED', async ({ word, language }) => {
    const entry = reading.currentPageDictionary[word]

    if (entry)
      await reading.updateDictionaryEntry(word, language, { ...entry, isUserDict: false })
  }, signal)
}
