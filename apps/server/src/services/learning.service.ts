import type { ReadingProfile } from '@injurka/insight-book-contracts'
import type { extractReadingVocabulary } from './reading-vocabulary'
import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { ERROR_CODES } from '../constants/error-codes'
import { bookRepository } from '../repositories/book.repository'
import { dictionaryRepository } from '../repositories/dictionary.repository'
import { learningRepository } from '../repositories/learning.repository'
import { AppError } from '../utils/errors'
import { singleflight } from '../utils/singleflight'
import { runWorkerTask } from '../workers/worker-client'

export async function getLearningFeed(userId: number, language: string, target: string) {
  const [languages, cards, due, quotes] = await Promise.all([
    learningRepository.languages(userId, target),
    dictionaryRepository.getReviewQueue(userId, language, target),
    dictionaryRepository.getReviewCount(userId, language, target),
    learningRepository.quotes(userId, language),
  ])

  return { languages, cards, due: due.count, quotes }
}

export async function getReadingProfile(userId: number, bookId: number, target: string): Promise<ReadingProfile> {
  const book = await bookRepository.getBookById(bookId, userId)

  if (!book)
    throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

  const language = normalizeLanguageCode(book.language)
  const manga = book.type === 'manga'
  const [lexicon, cards] = await Promise.all([
    singleflight.do(`lexicon:${bookId}:${language}:${book.updatedAt}`, () =>
      runWorkerTask<Awaited<ReturnType<typeof extractReadingVocabulary>>>('extractReadingVocabulary', { bookId, language, manga })),
    learningRepository.cards(userId, language, target),
  ])
  // Only the non-personal lexical pass can be shared across readers of the same book.
  const dictionary = new Map(cards.map(card => [card.word.normalize('NFKC').replace(/’/g, '\'').toLowerCase(), card]))
  const words = lexicon.words.map(({
    word,
    name,
    functional,
    pages,
    forms,
  }) => {
    const card = dictionary.get(word) ?? forms.map(form => dictionary.get(form)).find(Boolean)

    return {
      word,
      name,
      forms: forms.length ? forms : undefined,
      functional: functional || undefined,
      pages,
      card,
    }
  })

  return { language, totalPages: book.totalPages, covered: lexicon.covered, words }
}
