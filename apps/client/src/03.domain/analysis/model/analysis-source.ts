import type { AnalysisSource } from './types'
import { ref } from 'vue'
import { useReadingStore } from '~/03.domain/reading'

export function useAnalysisSource() {
  const reading = useReadingStore()
  const activeLanguage = ref<string | null>(null)
  const getCurrentBook = () => reading.currentBook

  function resolveEffectiveBook(source?: string | AnalysisSource) {
    if (typeof source === 'object')
      return { book: { id: source.bookId, language: source.language }, language: source.language }

    const languageOverride = source

    const currentBook = getCurrentBook()
    const language = languageOverride || activeLanguage.value || currentBook?.language || null

    if (!language)
      return { book: null, language: null }

    const book = currentBook || { id: 0, language }

    return { book, language }
  }

  function getDictionaryEntry(word: string) {
    const dict = reading.currentPageDictionary

    return dict[word] || dict[word.toLowerCase()]
  }

  return { activeLanguage, getCurrentBook, resolveEffectiveBook, getDictionaryEntry }
}

export type AnalysisContext = ReturnType<typeof useAnalysisSource>
