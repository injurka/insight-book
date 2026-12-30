import type { UpdateBookDto, UpdateStatsDto } from '@injurka/insight-book-contracts'
import type { DatabaseExecutor } from '../db'
import type { books } from '../db/schema'
import type { IBookRepository } from '../repositories/interfaces'
import type { LlmConfig, PagePayload } from '../types'
import path from 'node:path'
import { EPUB_NLP_VERSION } from '@injurka/insight-book-contracts'
import { getAiConfig } from '~/utils/ai-config'
import { decompressData } from '~/utils/compression'
import { extractUniqueWordsFromHtml, normalizeLanguageCode, safeDecodeUriComponent } from '~/utils/helpers'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import { bookRepository } from '../repositories/book.repository'
import { AppError } from '../utils/errors'
import { isSafePublicImageFilename, sanitizeImageUpload } from '../utils/image-upload'
import { logger } from '../utils/logger'
import { mangaOcrVersion } from '../utils/manga-ocr-version'
import { singleflight } from '../utils/singleflight'
import { runWorkerTask } from '../workers/worker-client'
import { activityService } from './activity.service'
import { bookAnalysisService } from './book-analysis.service'
import { signBookAssetsInHtml } from './book-parsers/book-asset.utils'
import { dictionaryService } from './dictionary.service'
import { generateTts } from './llm.service'
import { recognizeMangaImage } from './manga-ocr'
import { storageService } from './storage.service'

function readNlpPage(data: Buffer | undefined, language: string) {
  if (!data)
    return

  try {
    const payload = JSON.parse(decompressData(data)) as PagePayload

    if (payload.nlpVersion === EPUB_NLP_VERSION && payload.nlpLanguage === language && typeof payload.content === 'string') {
      delete payload.pageDictionary

      return payload
    }
  }
  catch {
    // Regenerate corrupted cache entries from the original EPUB.
  }
}

// A manual re-run can change a page even when the recognition settings
// remain the same. Other clients must replace their local copy on next read.
function pageOcrVersion(version: string, revision: string | null) {
  return revision ? `${version}:${revision}` : version
}

function parseJsonField<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string')
    return (value as T) ?? fallback

  try {
    return JSON.parse(value) as T
  }
  catch {
    return fallback
  }
}

function metadataPatch(body: UpdateBookDto) {
  // Older forms sent a complete snapshot, including a potentially withdrawn request.
  const publicStatus = Object.keys(body).length === 1 ? body.publicStatus : undefined

  if (publicStatus !== undefined && publicStatus !== 'private' && publicStatus !== 'pending')
    throw new AppError(403, ERROR_CODES.AUTH.FORBIDDEN, 'Only administrators can publish books')

  return {
    title: body.title,
    author: body.author,
    language: body.language ? normalizeLanguageCode(body.language) : undefined,
    series: body.series,
    seriesNumber: body.seriesNumber,
    createdAt: body.createdAt,
    publicStatus,
    textDirection: body.textDirection,
  }
}

export class BookService {
  constructor(private bookRepo: IBookRepository = bookRepository) { }
  async getPublicBooks(
    page: number,
    limit: number,
    tag: string | null,
    search: string | null,
    language: string | null,
    targetLang: string,
    _userId: number | null,
  ) {
    const conditions = this.bookRepo.buildPublicConditions(tag, search, language)
    const total = await this.bookRepo.countPublicBooks(conditions)
    const rows = await this.bookRepo.getPublicBooksBaseQuery(page, limit, conditions)

    const bookIds = rows.map((r: { book: { id: number } }) => r.book.id)
    const llmCounts = await this.bookRepo.getLlmCounts(bookIds, targetLang)
    const countMap = new Map(llmCounts.map((r: { bookId: number, count: number }) => [r.bookId, r.count]))

    const data = rows.map((r: {
      book: { id: number, [key: string]: unknown }
      stats?: { tags?: string | null, posDistribution?: unknown, topWords?: unknown, [key: string]: unknown } | null
    }) => ({
      ...r.book,
      stats: r.stats
        ? {
            ...r.stats,
            tags: parseJsonField<string[]>(r.stats.tags, []),
            ...(r.stats.posDistribution !== undefined
              ? { posDistribution: parseJsonField(r.stats.posDistribution, null) }
              : {}),
            ...(r.stats.topWords !== undefined
              ? { topWords: parseJsonField(r.stats.topWords, null) }
              : {}),
          }
        : null,
      currentPage: null,
      status: 'reading',
      isFavorite: false,
      collection: null,
      progressUpdatedAt: null,
      analysesCount: countMap.get(r.book.id) || 0,
    }))

    const languages = page === 1 ? await this.bookRepo.getPublicLanguages() : undefined

    return {
      data,
      total,
      page,
      limit,
      languages,
    }
  }

  async getUserBooks(userId: number, targetLang: string) {
    const allBooks = await this.bookRepo.getUserBooks(userId)

    const result = allBooks
      .filter((b: {
        userId: number | null
        progresses: { currentPage?: number, status?: string, isFavorite?: boolean, collection?: string | null, updatedAt?: string }[]
      }) => b.userId === userId || b.progresses.length > 0)
      .map((book: {
        id: number
        updatedAt: string
        progresses: { currentPage?: number, status?: string, isFavorite?: boolean, collection?: string | null, updatedAt?: string }[]
        [key: string]: unknown
      }) => {
        const progress = book.progresses[0]
        const { progresses, ...bookData } = book

        return {
          ...bookData,
          currentPage: progress?.currentPage ?? null,
          status: progress?.status ?? 'reading',
          isFavorite: progress?.isFavorite ?? false,
          collection: progress?.collection ?? null,
          progressUpdatedAt: progress?.updatedAt ?? null,
        }
      })

    const bookIds = result.map(b => b.id)
    const llmCounts = await this.bookRepo.getLlmCounts(bookIds, targetLang)
    const countMap = new Map(llmCounts.map(r => [r.bookId, r.count]))

    const finalResult = result.map(b => ({
      ...b,
      analysesCount: countMap.get(b.id) || 0,
    }))

    finalResult.sort((a, b) => {
      const tA = new Date(a.progressUpdatedAt || a.updatedAt).getTime()
      const tB = new Date(b.progressUpdatedAt || b.updatedAt).getTime()

      return tB - tA
    })

    return finalResult
  }

  async getBookInfo(id: number, userId: number | null, targetLang: string) {
    const book = await this.bookRepo.getBookById(id, userId)

    if (!book)
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

    const progress = book.progresses ? book.progresses[0] : null
    const { progresses, stats, ...bookData } = book
    const statsResult = stats
      ? {
          ...stats,
          tags: stats.tags ? JSON.parse(stats.tags) : [],
          posDistribution: stats.posDistribution ? JSON.parse(stats.posDistribution) : null,
          topWords: stats.topWords ? JSON.parse(stats.topWords) : null,
        }
      : null

    const [counts, analyzedPagesRes] = await Promise.all([
      this.bookRepo.getBookAnalysesCounts(id, targetLang),
      book.type === 'manga' ? this.bookRepo.getMangaPagesCount(id, mangaOcrVersion(book, getAiConfig().ocr)) : this.bookRepo.getTokenizedPagesCount(id),
    ])
    const analyzedPages = analyzedPagesRes?.count ?? 0

    if (statsResult && book.type === 'manga' && analyzedPages < book.totalPages) {
      // The lexical profile of an older edition or OCR model is incomplete.
      Object.assign(statsResult, {
        topWords: null,
        posDistribution: null,
        lexicalDiversity: null,
        totalSentences: 0,
        totalWords: 0,
      })
    }

    const cachedSentences = counts.sentencesCountRes?.count ?? 0
    const cachedWords = counts.wordsCountRes?.count ?? 0

    return {
      ...bookData,
      currentPage: progress?.currentPage ?? null,
      status: progress?.status ?? 'reading',
      isFavorite: progress?.isFavorite ?? false,
      collection: progress?.collection ?? null,
      toc: book.toc ? JSON.parse(book.toc) : [],
      stats: statsResult,
      analysesCount: cachedSentences + cachedWords,
      analyzedPages,
      cachedSentences,
      cachedWords,
      cachedTts: counts.ttsCountRes?.count || 0,
    }
  }

  async startReading(id: number, userId: number) {
    const book = await this.bookRepo.findFirstBook(id)

    if (!book)
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

    if (!book.isPublic && book.userId !== userId)
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    await this.bookRepo.startReadingProgress(id, userId)

    return { success: true }
  }

  private async checkDraft(
    book: typeof books.$inferSelect,
    userId: number,
    body: UpdateBookDto,
    tx: DatabaseExecutor,
  ) {
    const { expected } = body

    if (!expected)
      return

    const progress = expected.isFavorite !== undefined || expected.collection !== undefined || expected.status !== undefined
      ? await this.bookRepo.findReadingProgress(book.id, userId, tx)
      : undefined
    const saved = {
      ...book,
      status: progress?.status ?? 'reading',
      isFavorite: progress?.isFavorite ?? false,
      collection: progress?.collection ?? null,
    }

    // A retried save is safe if the requested value is already in place.
    for (const field of Object.keys(expected) as (keyof typeof expected)[]) {
      if (body[field] !== undefined && saved[field] !== expected[field] && saved[field] !== body[field])
        throw new AppError(409, ERROR_CODES.BOOK.EDIT_CONFLICT, 'The same book field has changed')
    }
  }

  async updateBook(id: number, userId: number, body: UpdateBookDto) {
    return db.transaction(async (tx) => {
      const book = await this.bookRepo.findFirstBook(id, tx)

      if (!book || (book.userId !== userId && !book.isPublic))
        throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

      await this.checkDraft(
        book,
        userId,
        body,
        tx,
      )
      const metadata = metadataPatch(body)
      const keys = Object.keys(metadata) as (keyof typeof metadata)[]

      if (keys.some(key => metadata[key] !== undefined && metadata[key] !== book[key])) {
        if (book.userId !== userId || book.isPublic || book.publicStatus === 'public')
          throw new AppError(403, ERROR_CODES.BOOK.CANNOT_EDIT_PUBLIC, 'Cannot edit public book')

        const updated = await this.bookRepo.updateBook(book, metadata, tx)

        if (!updated)
          throw new AppError(409, ERROR_CODES.BOOK.STALE_REVIEW, 'Book changed while editing')
      }

      const progressKeys = ['currentPage', 'status', 'isFavorite', 'collection'] as const

      if (progressKeys.some(key => body[key] !== undefined)) {
        await this.bookRepo.upsertReadingProgress(
          id,
          userId,
          body,
          tx,
        )
      }

      return { success: true }
    })
  }

  async updateCover(id: number, userId: number, file: File) {
    const oldBook = await this.bookRepo.getOldBookForCover(id)

    if (!oldBook || oldBook.userId !== userId)
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    const { buffer, ext, contentType } = await sanitizeImageUpload(file, { maxWidth: 1200, maxHeight: 1800 })
    const filename = `${Date.now()}_${crypto.randomUUID().slice(0, 8)}_cover${ext}`

    await storageService.uploadFile(`covers/${filename}`, buffer, contentType)
    const coverUrl = `/api/uploads/covers/${filename}`

    if (!await this.bookRepo.updateCoverUrl(id, coverUrl, oldBook)) {
      await storageService.deleteFile(`covers/${filename}`)
      throw new AppError(409, ERROR_CODES.BOOK.STALE_REVIEW, 'Book changed while uploading cover')
    }

    if (oldBook.coverUrl && oldBook.coverUrl.startsWith('/api/uploads/covers/')) {
      const oldFile = oldBook.coverUrl.slice('/api/uploads/covers/'.length)

      if (isSafePublicImageFilename(oldFile))
        await storageService.deleteFile(`covers/${oldFile}`)
    }

    return { success: true, coverUrl }
  }

  async updateStats(id: number, userId: number, body: UpdateStatsDto) {
    return db.transaction(async (tx) => {
      const book = await this.bookRepo.findFirstBook(id, tx)

      if (!book || book.userId !== userId)
        throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

      const { description, difficulty, tags } = body

      if (description === undefined && difficulty === undefined && tags === undefined)
        throw new AppError(400, ERROR_CODES.SYSTEM.NO_DATA_TO_UPDATE, 'No data to update')

      await this.bookRepo.upsertBookStats(id, { description, difficulty, tags: JSON.stringify(tags) }, tx)
      const stats = await this.bookRepo.getBookStats(id, tx)

      return {
        success: true,
        stats: stats
          ? {
              ...stats,
              tags: parseJsonField(stats.tags, []),
              posDistribution: parseJsonField(stats.posDistribution, null),
              topWords: parseJsonField(stats.topWords, null),
            }
          : null,
      }
    })
  }

  async deleteBook(id: number, userId: number) {
    const book = await this.bookRepo.getBookForDeletion(id)

    if (!book)
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

    if (book.userId !== userId) {
      await this.bookRepo.removeFromLibrary(id, userId)

      return { success: true }
    }

    if (book.isPublic || book.publicStatus === 'public') {
      throw new AppError(403, ERROR_CODES.BOOK.CANNOT_DELETE_PUBLIC, 'Cannot delete public book')
    }

    if (!await this.bookRepo.deleteBook(id, userId, book.reviewRevision))
      throw new AppError(409, ERROR_CODES.BOOK.STALE_REVIEW, 'Book changed before deletion')

    try {
      if (book.filePath) {
        const folderName = path.basename(book.filePath)
        await storageService.deleteFolder(`books/${folderName}`)
      }

      if (book.coverUrl && book.coverUrl.startsWith('/api/uploads/covers/')) {
        const coverFilename = book.coverUrl.slice('/api/uploads/covers/'.length)

        if (isSafePublicImageFilename(coverFilename))
          await storageService.deleteFile(`covers/${coverFilename}`)
      }
    }
    catch (err: unknown) {
      logger.warn(err as Error, `[File Delete Warning] Не удалось удалить файлы книги:`)
    }

    return { success: true }
  }

  async getToc(id: number, userId: number) {
    const book = await this.bookRepo.getBookToc(id)

    if (!book || (book.userId !== userId && !book.isPublic))
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied to book')

    return book.toc ? JSON.parse(book.toc) : []
  }

  async getPage(
    bookId: number,
    pageNum: number,
    userId: number,
    isSync: boolean,
    config: LlmConfig,
  ) {
    const book = await this.bookRepo.getBookForPage(bookId)

    if (!book)
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

    const bookLang = normalizeLanguageCode(book.language)

    if (book.userId !== userId && !book.isPublic)
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied to book')

    if (book.type === 'manga') {
      const row = await this.bookRepo.getMangaPageMetadata(bookId, pageNum)

      if (!row)
        throw new AppError(404, ERROR_CODES.BOOK.MANGA_NOT_FOUND, 'Manga page not found')

      const ocrVersion = mangaOcrVersion(book, { model: config.ocrModel, refinementModel: config.ocrRefinementModel })

      return {
        bookId,
        pageNum,
        totalPages: book.totalPages,
        type: 'manga' as const,
        imageUrl: `/api/books/${bookId}/page/${pageNum}/image`,
        imageWidth: row.imageWidth,
        imageHeight: row.imageHeight,
        ocrVersion: pageOcrVersion(ocrVersion, row.ocrVersion === ocrVersion ? row.ocrRevision : null),
        content: '',
      }
    }

    const finish = async (payload: PagePayload) => {
      const content = signBookAssetsInHtml(payload.content, bookId)

      if (!isSync)
        await activityService.trackActivity(userId, 'pagesRead', 1)

      return { ...payload, content }
    }
    const cached = await this.bookRepo.getNlpCache(bookId, pageNum)
    const parsed = readNlpPage(cached?.data, bookLang)

    if (parsed)
      return finish(parsed)

    const pageRow = await this.bookRepo.getBookPageContent(bookId, pageNum)

    if (!pageRow) {
      throw new AppError(
        404,
        ERROR_CODES.BOOK.PAGE_NOT_FOUND,
        'Page not found',
        { pageNum },
      )
    }

    const { processedHtml } = await runWorkerTask<{ processedHtml: string }>('tokenizeHtmlPage', { html: pageRow.content, language: bookLang })
    const payload: PagePayload = {
      bookId,
      pageNum,
      totalPages: book.totalPages,
      content: processedHtml,
      type: 'epub',
      nlpVersion: EPUB_NLP_VERSION,
      nlpLanguage: bookLang,
    }

    const saved = await this.bookRepo.upsertNlpCache(
      bookId,
      pageNum,
      JSON.stringify(payload),
      bookLang,
    )

    if (!saved)
      throw new AppError(409, 'BOOK_LANGUAGE_CHANGED', 'Book language changed while processing page')

    return finish(payload)
  }

  async confirmMangaRead(bookId: number, pageNum: number, userId: number) {
    const book = await this.bookRepo.getBookForPage(bookId)

    if (!book || book.type !== 'manga' || (book.userId !== userId && !book.isPublic)
      || !Number.isInteger(pageNum) || pageNum < 1 || pageNum > book.totalPages) {
      throw new AppError(404, ERROR_CODES.BOOK.MANGA_NOT_FOUND, 'Manga page not found')
    }

    const page = await this.bookRepo.getMangaPageMetadata(bookId, pageNum)

    if (!page?.imageUrl)
      throw new AppError(404, ERROR_CODES.BOOK.MANGA_NOT_FOUND, 'Manga page not found')

    await activityService.trackActivity(userId, 'pagesRead', 1)

    return { success: true }
  }

  private async refreshMangaVocabulary(
    bookId: number,
    total: number,
    owner: number | null,
    version: string,
  ) {
    if (!owner)
      return

    try {
      const pages = await this.bookRepo.getMangaPagesCount(bookId, version)

      if (pages?.count === total) {
        await singleflight.do(`manga-vocabulary:${bookId}:${total}:${version}`, () =>
          bookAnalysisService.analyzeVocabulary(bookId, owner))
      }
    }
    catch (error) {
      logger.warn(error, 'Could not refresh manga vocabulary')
    }
  }

  async getMangaOcr(
    bookId: number,
    pageNum: number,
    userId: number,
    config: LlmConfig,
    refresh = false,
  ) {
    // Authorize each caller before sharing a recognition job.
    const book = await this.bookRepo.getBookForPage(bookId)

    if (!book || book.type !== 'manga' || (book.userId !== userId && !book.isPublic))
      throw new AppError(404, ERROR_CODES.BOOK.MANGA_NOT_FOUND, 'Manga page not found')

    if (refresh) {
      const user = await this.bookRepo.getUserRole(userId)

      if (user?.role !== 'admin')
        throw new AppError(403, ERROR_CODES.SYSTEM.ADMIN_ONLY, 'Only administrators can replace OCR data')
    }

    const language = normalizeLanguageCode(book.language)
    const ocrVersion = mangaOcrVersion(book, { model: config.ocrModel, refinementModel: config.ocrRefinementModel })

    return singleflight.do(`ocr:${bookId}:${pageNum}:${ocrVersion}`, async () => {
      const row = await this.bookRepo.getMangaPage(bookId, pageNum)

      if (!row)
        throw new AppError(404, ERROR_CODES.BOOK.MANGA_NOT_FOUND, 'Manga page not found')

      try {
        const cached = !refresh && row.ocrVersion === ocrVersion ? parseJsonField<unknown>(row.ocrData, null) : null
        let blocks = Array.isArray(cached) ? cached : null
        let revision = row.ocrRevision

        if (!blocks) {
          blocks = await recognizeMangaImage(
            row,
            userId,
            language,
            book.textDirection,
            config,
          )
          const current = await this.bookRepo.getBookForPage(bookId)

          if (!current || mangaOcrVersion(current, getAiConfig().ocr) !== ocrVersion)
            throw new AppError(409, ERROR_CODES.OCR.PROCESSING_FAILED, 'OCR settings changed during recognition')

          revision = crypto.randomUUID()
          await this.bookRepo.updateMangaPageOcr(
            row.id,
            JSON.stringify(blocks),
            ocrVersion,
            revision,
          )
          void this.refreshMangaVocabulary(
            bookId,
            current.totalPages,
            current.userId,
            ocrVersion,
          )
        }

        const { processedBlocks } = blocks.length
          ? await runWorkerTask<{ processedBlocks: unknown[] }>('tokenizeOcrBlocks', { blocks, language })
          : { processedBlocks: [] }

        return { ocrVersion: pageOcrVersion(ocrVersion, revision), ocrBlocks: processedBlocks }
      }
      catch (error) {
        if (error instanceof AppError)
          throw error

        logger.error(error, 'Manga OCR failed')
        throw new AppError(502, ERROR_CODES.OCR.PROCESSING_FAILED, 'Could not recognize page')
      }
    })
  }

  async getPageDictionary(
    bookId: number,
    pageNum: number,
    userId: number,
    targetLang: string,
  ) {
    const book = await this.bookRepo.getBookLangAndType(bookId)

    if (!book)
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

    if (book.userId !== userId && !book.isPublic)
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied to book')

    let uniqueWords: string[] = []
    const bookLang = normalizeLanguageCode(book.language)

    const loadTextWords = async () => {
      const cached = await this.bookRepo.getNlpCache(bookId, pageNum)

      const parsed = readNlpPage(cached?.data, bookLang)

      if (parsed) {
        uniqueWords = extractUniqueWordsFromHtml(parsed.content)
      }
      else {
        const pageRow = await this.bookRepo.getBookPageInfo(bookId, pageNum)

        if (pageRow) {
          const { uniqueWords: epWords } = await runWorkerTask<{ uniqueWords: string[] }>('tokenizeHtmlPage', { html: pageRow.content, language: bookLang })
          uniqueWords = epWords
        }
      }
    }

    if (book.type === 'manga') {
      const pageRow = await this.bookRepo.getMangaPageInfo(bookId, pageNum)
      const ocrBlocks = pageRow?.ocrData && pageRow.ocrVersion === mangaOcrVersion(book, getAiConfig().ocr)
        ? JSON.parse(pageRow.ocrData)
        : []

      if (ocrBlocks && ocrBlocks.length > 0) {
        const { uniqueWords: ocrWords } = await runWorkerTask<{ uniqueWords: string[] }>('tokenizeOcrBlocks', { blocks: ocrBlocks, language: bookLang })
        uniqueWords = ocrWords
      }
    }
    else {
      await loadTextWords()
    }

    return dictionaryService.lookupWords(
      uniqueWords,
      bookLang,
      targetLang,
      userId,
    )
  }

  async lookupWord(
    bookId: number,
    word: string,
    userId: number,
    targetLang: string,
  ) {
    const book = await this.bookRepo.getBookLanguage(bookId)

    if (!book || (book.userId !== userId && !book.isPublic))
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    const lang = normalizeLanguageCode(book.language || 'en')
    const entry = await dictionaryService.lookupSingleWord(
      safeDecodeUriComponent(word),
      lang,
      targetLang,
      userId,
    )

    if (!entry)
      throw new AppError(404, ERROR_CODES.DICTIONARY.WORD_NOT_FOUND, 'Word not found in local dictionary')

    return entry
  }

  async generateTts(
    bookId: number,
    userId: number,
    text: string,
    voice: string,
    forceCacheBypass: boolean,
    config: LlmConfig,
  ) {
    const book = await this.bookRepo.getBookUserIdAndPublic(bookId)

    if (!book || (book.userId !== userId && !book.isPublic))
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    if (forceCacheBypass) {
      const user = await this.bookRepo.getUserRole(userId)

      if (user?.role !== 'admin')
        throw new AppError(403, ERROR_CODES.SYSTEM.ADMIN_ONLY, 'Only administrators can bypass cache')
    }

    return generateTts(
      userId,
      bookId,
      text,
      config,
      voice,
      forceCacheBypass,
    )
  }

  async standaloneTts(
    userId: number,
    text: string,
    voice: string,
    forceCacheBypass: boolean,
    config: LlmConfig,
  ) {
    if (forceCacheBypass) {
      const user = await this.bookRepo.getUserRole(userId)

      if (user?.role !== 'admin')
        throw new AppError(403, ERROR_CODES.SYSTEM.ADMIN_ONLY, 'Only administrators can bypass cache')
    }

    return generateTts(
      userId,
      null,
      text,
      config,
      voice,
      forceCacheBypass,
    )
  }
}

export const bookService = new BookService()
