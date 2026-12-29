import type { BookSentenceCoverage } from '@injurka/insight-book-contracts'
import type { BatchAnalysisRequest, BookStats, LlmConfig } from '../types'
import { parse as parseHtml } from 'node-html-parser'
import { normalizeLanguageCode } from '~/utils/helpers'
import { ERROR_CODES } from '../constants/error-codes'
import { bookRepository } from '../repositories/book.repository'
import { AppError } from '../utils/errors'
import { singleflight } from '../utils/singleflight'
import { runWorkerTask } from '../workers/worker-client'
import { analyzeBatch, analyzeBookExcerpt, analyzeMangaInfo, analyzeSentence, checkCacheBatch } from './llm.service'

export class BookAnalysisService {
  async getSentenceCoverage(bookId: number, userId: number | null, targetLanguage: string) {
    const book = await bookRepository.getBookLangAndType(bookId)

    if (!book || (book.userId !== userId && !book.isPublic))
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

    const language = normalizeLanguageCode(book.language)

    return singleflight.do(`sentence-coverage:${bookId}:${language}:${targetLanguage}`, () =>
      runWorkerTask<BookSentenceCoverage>('getBookSentenceCoverage', { bookId, type: book.type, language, targetLanguage }))
  }

  async getAllCache(bookId: number, userId: number, targetLang: string) {
    const book = await bookRepository.getBookLanguage(bookId)

    if (!book || (book.userId !== userId && !book.isPublic))
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    const results = await bookRepository.getAllBookLlmCache(bookId, targetLang, normalizeLanguageCode(book.language))

    return { results }
  }

  async analyzeVocabulary(id: number, userId: number) {
    const book = await bookRepository.findFirstBook(id)

    if (!book || book.userId !== userId)
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    const result = await runWorkerTask<Pick<BookStats, 'posDistribution' | 'topWords' | 'lexicalDiversity' | 'totalSentences' | 'totalWords'>>('analyzeBookVocabulary', { bookId: id, language: normalizeLanguageCode(book.language) })
    const saved = await bookRepository.saveAnalyzedStats(id, book.language, {
      posDistribution: JSON.stringify(result.posDistribution),
      topWords: JSON.stringify(result.topWords),
      lexicalDiversity: result.lexicalDiversity,
      totalSentences: result.totalSentences,
      totalWords: result.totalWords,
    })

    if (!saved)
      throw new AppError(409, 'BOOK_LANGUAGE_CHANGED', 'Book language changed while processing stats')

    return { success: true, lexicalStats: result }
  }

  async analyzeBookStats(id: number, userId: number, config: LlmConfig) {
    const book = await bookRepository.findFirstBook(id)

    if (!book || book.userId !== userId)
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    let aiData
    let totalItems = 0
    const uniqueSet = new Set<string>()

    if (book.type === 'manga') {
      aiData = await analyzeMangaInfo(
        userId,
        book.title,
        book.author || '',
        normalizeLanguageCode(book.language),
        config,
      )
    }
    else {
      const pages = await bookRepository.getBookPages(id)

      if (!pages.length)
        throw new AppError(400, ERROR_CODES.BOOK.NO_PAGES_TO_ANALYZE, 'No pages to analyze')

      function buildExcerpt() {
        let excerpt = ''

        for (const p of pages) {
          if (excerpt.length >= 3000)
            break

          const plainText = parseHtml(p.content).textContent
          excerpt += `${plainText}\n`
        }

        excerpt = excerpt.substring(0, 3000)

        return excerpt
      }

      const excerpt = buildExcerpt()

      aiData = await analyzeBookExcerpt(userId, excerpt, config)

      const normLang = normalizeLanguageCode(book.language)

      function countPageTerms() {
        for (const p of pages) {
          const plainText = parseHtml(p.content).textContent

          if (normLang === 'zh' || normLang === 'ja') {
            const chars = plainText.match(/[\p{L}\p{N}]/gu) || []
            totalItems += chars.length

            for (const c of chars) uniqueSet.add(c)
          }
          else {
            const words = plainText.match(/[\p{L}\p{N}]+/gu) || []
            totalItems += words.length

            for (const w of words) uniqueSet.add(w.toLowerCase())
          }
        }
      }

      countPageTerms()
    }

    const tagsJson = JSON.stringify(aiData.tags || [])
    const descriptionJson = typeof aiData.description === 'string' ? aiData.description : JSON.stringify(aiData.description || {})

    const saved = await bookRepository.saveAnalyzedStats(id, book.language, {
      description: descriptionJson,
      difficulty: aiData.difficulty,
      tags: tagsJson,
      totalChars: totalItems,
      uniqueChars: uniqueSet.size,
    })

    if (!saved)
      throw new AppError(409, 'BOOK_LANGUAGE_CHANGED', 'Book language changed while processing stats')

    const newStats = await bookRepository.getBookStats(id)

    return { success: true, stats: newStats ? { ...newStats, tags: newStats.tags ? JSON.parse(newStats.tags) : [], posDistribution: newStats.posDistribution ? JSON.parse(newStats.posDistribution) : null, topWords: newStats.topWords ? JSON.parse(newStats.topWords) : null } : null }
  }

  async checkCache(
    bookId: number,
    userId: number,
    items: { text: string, type: 'sentence' | 'word' }[],
    language: string,
    targetLang: string,
  ) {
    const book = await bookRepository.getBookUserIdAndPublic(bookId)

    if (!book || (book.userId !== userId && !book.isPublic))
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    const results = await checkCacheBatch(
      bookId,
      items,
      normalizeLanguageCode(language),
      targetLang,
    )

    if (Buffer.byteLength(JSON.stringify({ results })) > 1024 * 1024)
      throw new AppError(413, 'CACHE_BATCH_TOO_LARGE', 'Split this cache request into smaller batches')

    return results
  }

  async analyzeSentence(
    bookId: number,
    userId: number,
    sentence: string,
    language: string,
    context: string,
    targetLang: string,
    type: string,
    config: LlmConfig,
    refresh?: boolean,
  ) {
    const book = await bookRepository.getBookUserIdAndPublic(bookId)

    if (!book || (book.userId !== userId && !book.isPublic))
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    return analyzeSentence(
      userId,
      bookId,
      sentence,
      normalizeLanguageCode(language),
      targetLang,
      config,
      context,
      type as 'sentence' | 'word',
      refresh,
    )
  }

  async analyzeBatch(
    bookId: number,
    userId: number,
    items: BatchAnalysisRequest[],
    language: string,
    targetLang: string,
    config: LlmConfig,
  ) {
    const book = await bookRepository.getBookUserIdAndPublic(bookId)

    if (!book || (book.userId !== userId && !book.isPublic))
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    return analyzeBatch(
      userId,
      bookId,
      items,
      normalizeLanguageCode(language),
      targetLang,
      config,
    )
  }
}

export const bookAnalysisService = new BookAnalysisService()
