import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { useScopedMutation } from '~/01.shared/composables/use-scoped-mutation'
import { useBookStore } from '~/03.domain/book'
import { useRepos } from '~/03.domain/repositories'

export function useBookAnalysis() {
  const { book } = useRepos()
  const books = useBookStore()
  const { trackEvent } = useTracking()
  const full = useScopedMutation((id: number) => {
    trackEvent('book_full_analysis_started', { bookId: id })

    return book.analyzeBook(id)
  }, ({ stats }, id) => books.commitBook(id, { stats }))

  const vocabulary = useScopedMutation((id: number) => {
    trackEvent('vocabulary_analysis_started', { bookId: id })

    return book.analyzeVocabulary(id)
  }, ({ lexicalStats }, id) => {
    const existing = books.findBook(id)?.stats ?? {
      bookId: id,
      description: '',
      difficulty: '',
      tags: [],
      totalChars: 0,
      uniqueChars: 0,
    }

    return books.commitBook(id, { stats: { ...existing, ...lexicalStats } })
  })

  return {
    analyzeFullBook: full.mutateAsync,
    analyzeVocabulary: vocabulary.mutateAsync,
    isAnalyzingBook: full.isLoading,
    isAnalyzingVocab: vocabulary.isLoading,
  }
}
