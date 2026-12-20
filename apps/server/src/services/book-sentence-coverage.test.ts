import { expect, it, spyOn } from 'bun:test'
import { bookRepository } from '../repositories/book.repository'
import { compressData } from '../utils/compression'
import { hashSentence } from '../utils/helpers'
import { getBookSentenceCoverage } from './book-sentence-coverage'

const book = { bookId: 42, type: 'epub', language: 'en', targetLanguage: 'ru' }

function cachedSentence(sentence: string, analysis: unknown) {
  return { hasTranslation: null, sentenceHash: hashSentence(sentence, book.language, book.targetLanguage), analysis: compressData(JSON.stringify(analysis)) }
}

function mockPages(count: number) {
  const pages = Array.from({ length: count }, (_, i) => ({ id: i + 1, revision: '' }))
  const metadata = spyOn(bookRepository, 'getCoveragePages').mockResolvedValue(pages)
  const statuses = spyOn(bookRepository, 'cacheTranslationStatus').mockResolvedValue()

  return {
    pages,
    restore: () => {
      metadata.mockRestore()
      statuses.mockRestore()
    },
  }
}

it('counts repeated sentences across HTML fragments and ignores unrelated or unusable cache entries', async () => {
  const mock = mockPages(2)
  const pages = spyOn(bookRepository, 'getCoverageContent').mockResolvedValue([
    { id: 1, content: '<p>Good <em>morning.</em> Good morning.</p><p>Empty translation. Legacy record.</p>' },
    { id: 2, content: '<p>Broken record.</p>' },
  ])
  const analyses = spyOn(bookRepository, 'getBookSentenceAnalyses').mockResolvedValue([
    cachedSentence('Good morning.', { translation: 'Доброе утро.' }),
    cachedSentence('Empty translation.', { translation: ' ' }),
    cachedSentence('Legacy record.', { translation: 'Старая запись.', vocabulary: ['legacy'] }),
    cachedSentence('Another book.', { translation: 'Другая книга.' }),
    { ...cachedSentence('Broken record.', {}), analysis: Buffer.from('broken') },
  ])

  try {
    expect(await getBookSentenceCoverage(book)).toEqual({ translated: 2, total: 5 })
    expect(analyses).toHaveBeenCalledWith(book.bookId, 'en', 'ru')
  }
  finally {
    mock.restore()
    pages.mockRestore()
    analyses.mockRestore()
  }
})

it('counts text from manga OCR and skips malformed pages and non-text blocks', async () => {
  const mock = mockPages(2)
  const pages = spyOn(bookRepository, 'getCoverageContent').mockResolvedValue([
    { id: 1, content: '[' },
    { id: 2, content: JSON.stringify([{ text: 'Good morning. Hello again.' }, { image: true }, { text: '?!' }]) },
  ])
  const analyses = spyOn(bookRepository, 'getBookSentenceAnalyses').mockResolvedValue([
    cachedSentence('Hello again.', { translation: 'Снова привет.' }),
  ])

  try {
    expect(await getBookSentenceCoverage({ ...book, type: 'manga' })).toEqual({ translated: 1, total: 2 })
    expect(pages).toHaveBeenCalledWith(book.bookId, true, [1, 2])
    analyses.mockResolvedValue([])
    expect(await getBookSentenceCoverage({ ...book, type: 'manga' })).toEqual({ translated: 0, total: 2 })
    expect(pages).toHaveBeenCalledTimes(1)
    mock.pages[1].revision = 'next'
    pages.mockResolvedValue([{ id: 2, content: JSON.stringify([{ text: 'New text.' }]) }])
    expect(await getBookSentenceCoverage({ ...book, type: 'manga' })).toEqual({ translated: 0, total: 1 })
    expect(pages).toHaveBeenLastCalledWith(book.bookId, true, [2])
  }
  finally {
    mock.restore()
    pages.mockRestore()
    analyses.mockRestore()
  }
})

it('skips the analysis query when the book has no sentences', async () => {
  const mock = mockPages(2)
  const pages = spyOn(bookRepository, 'getCoverageContent').mockResolvedValue([{ id: 1, content: '' }, { id: 2, content: '<p>?!</p>' }])
  const analyses = spyOn(bookRepository, 'getBookSentenceAnalyses').mockResolvedValue([])

  try {
    expect(await getBookSentenceCoverage({ ...book, bookId: 43 })).toEqual({ translated: 0, total: 0 })
    expect(analyses).not.toHaveBeenCalled()
  }
  finally {
    mock.restore()
    pages.mockRestore()
    analyses.mockRestore()
  }
})
