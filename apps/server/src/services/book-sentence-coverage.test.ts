import { expect, it, spyOn } from 'bun:test'
import { bookRepository } from '../repositories/book.repository'
import { compressData } from '../utils/compression'
import { hashSentence } from '../utils/helpers'
import { getBookSentenceCoverage } from './book-sentence-coverage'

const book = { bookId: 42, type: 'epub', language: 'en', targetLanguage: 'ru' }

function cachedSentence(sentence: string, analysis: unknown) {
  return { sentenceHash: hashSentence(sentence, book.language, book.targetLanguage), analysis: compressData(JSON.stringify(analysis)) }
}

it('counts repeated sentences across HTML fragments and ignores unrelated or unusable cache entries', async () => {
  const pages = spyOn(bookRepository, 'getBookPages').mockResolvedValue([
    { content: '<p>Good <em>morning.</em> Good morning.</p><p>Empty translation. Legacy record.</p>' },
    { content: '<p>Broken record.</p>' },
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
    pages.mockRestore()
    analyses.mockRestore()
  }
})

it('counts text from manga OCR and skips malformed pages and non-text blocks', async () => {
  const pages = spyOn(bookRepository, 'getMangaOcrPages').mockResolvedValue([
    { content: '[' },
    { content: JSON.stringify([{ text: 'Good morning. Hello again.' }, { image: true }, { text: '?!' }]) },
  ])
  const analyses = spyOn(bookRepository, 'getBookSentenceAnalyses').mockResolvedValue([
    cachedSentence('Hello again.', { translation: 'Снова привет.' }),
  ])

  try {
    expect(await getBookSentenceCoverage({ ...book, type: 'manga' })).toEqual({ translated: 1, total: 2 })
    expect(pages).toHaveBeenCalledWith(book.bookId)
  }
  finally {
    pages.mockRestore()
    analyses.mockRestore()
  }
})

it('skips the analysis query when the book has no sentences', async () => {
  const pages = spyOn(bookRepository, 'getBookPages').mockResolvedValue([{ content: '' }, { content: '<p>?!</p>' }])
  const analyses = spyOn(bookRepository, 'getBookSentenceAnalyses').mockResolvedValue([])

  try {
    expect(await getBookSentenceCoverage(book)).toEqual({ translated: 0, total: 0 })
    expect(analyses).not.toHaveBeenCalled()
  }
  finally {
    pages.mockRestore()
    analyses.mockRestore()
  }
})
