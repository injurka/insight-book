import type { UpdateBookDto, UpdateStatsDto } from '@injurka/insight-book-contracts'
import type { IBookRepository } from '../repositories/interfaces'
import type { LlmConfig, PagePayload } from '../types'
import path from 'node:path'
import sharp from 'sharp'
import { decompressData } from '~/utils/compression'
import { extractUniqueWordsFromHtml, normalizeLanguageCode, safeDecodeUriComponent } from '~/utils/helpers'
import { ERROR_CODES } from '../constants/error-codes'
import { bookRepository } from '../repositories/book.repository'
import { AppError } from '../utils/errors'
import { isSafePublicImageFilename, sanitizeImageUpload } from '../utils/image-upload'
import { logger } from '../utils/logger'
import { singleflight } from '../utils/singleflight'
import { runWorkerTask } from '../workers/worker-client'
import { activityService } from './activity.service'
import { signBookAssetsInHtml } from './book-parsers/book-asset.utils'
import { dictionaryService } from './dictionary.service'
import { generateTts } from './llm.service'
import { recognizeMangaPage } from './ocr.service'
import { storageService } from './storage.service'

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
      book.type === 'manga' ? this.bookRepo.getMangaPagesCount(id) : this.bookRepo.getTokenizedPagesCount(id),
    ])
    const analyzedPages = analyzedPagesRes?.count ?? 0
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
      analysesCount: book.type === 'manga' ? analyzedPages : cachedSentences + cachedWords,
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

  async updateBook(id: number, userId: number, body: UpdateBookDto) {
    const book = await this.bookRepo.findFirstBook(id)

    if (!book)
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

    if (book.userId !== userId && !book.isPublic)
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

    const metadataKeys = ['title', 'author', 'language', 'series', 'seriesNumber', 'createdAt', 'publicStatus', 'textDirection'] as const
    const hasMetadataChanges = metadataKeys.some((key) => {
      if (body[key] === undefined)
        return false

      if (key === 'language' && body.language)
        return normalizeLanguageCode(body.language) !== book.language

      return body[key] !== (book as Record<string, unknown>)[key]
    })
    const isReadOnly = book.isPublic || book.publicStatus === 'public'

    if (hasMetadataChanges && isReadOnly)
      throw new AppError(403, ERROR_CODES.BOOK.CANNOT_EDIT_PUBLIC, 'Cannot edit public book')

    if (hasMetadataChanges && book.userId === userId) {
      const {
        title,
        author,
        language,
        series,
        seriesNumber,
        createdAt,
        publicStatus,
        textDirection,
      } = body

      if (publicStatus !== undefined && publicStatus !== 'private' && publicStatus !== 'pending') {
        throw new AppError(403, ERROR_CODES.AUTH.FORBIDDEN, 'Only administrators can publish books')
      }

      await this.bookRepo.updateBook(id, {
        title,
        author,
        language: language ? normalizeLanguageCode(language) : undefined,
        series,
        seriesNumber,
        createdAt,
        publicStatus,
        textDirection,
        updatedAt: new Date().toISOString(),
      })
    }

    const progressKeys = ['currentPage', 'status', 'isFavorite', 'collection'] as const
    const hasProgressChanges = progressKeys.some(key => body[key] !== undefined)

    if (hasProgressChanges) {
      await this.bookRepo.upsertReadingProgress(id, userId, body)
    }

    return { success: true }
  }

  async updateCover(id: number, userId: number, file: File) {
    const oldBook = await this.bookRepo.getOldBookForCover(id)

    if (!oldBook || oldBook.userId !== userId)
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    const { buffer, ext, contentType } = await sanitizeImageUpload(file, { maxWidth: 1200, maxHeight: 1800 })
    const filename = `${Date.now()}_${crypto.randomUUID().slice(0, 8)}_cover${ext}`

    await storageService.uploadFile(`covers/${filename}`, buffer, contentType)
    const coverUrl = `/api/uploads/covers/${filename}`

    await this.bookRepo.updateCoverUrl(id, coverUrl)

    if (oldBook.coverUrl && oldBook.coverUrl.startsWith('/api/uploads/covers/')) {
      const oldFile = oldBook.coverUrl.slice('/api/uploads/covers/'.length)

      if (isSafePublicImageFilename(oldFile))
        await storageService.deleteFile(`covers/${oldFile}`)
    }

    return { success: true, coverUrl }
  }

  async updateStats(id: number, userId: number, body: UpdateStatsDto) {
    const book = await this.bookRepo.findFirstBook(id)

    if (!book || book.userId !== userId)
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

    const tagsJson = JSON.stringify(body.tags || [])
    await this.bookRepo.upsertBookStats(id, { description: body.description || '', difficulty: body.difficulty || '', tags: tagsJson })

    const stats = await this.bookRepo.getBookStats(id)

    return { success: true, stats: stats ? { ...stats, tags: stats.tags ? JSON.parse(stats.tags) : [], posDistribution: stats.posDistribution ? JSON.parse(stats.posDistribution) : null, topWords: stats.topWords ? JSON.parse(stats.topWords) : null } : null }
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

    await this.bookRepo.deleteBook(id)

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

    if (!isSync) {
      // The reader persists the latest page through its coalesced PATCH queue.
      // Keep the activity counter here, but avoid a second DB write for every
      // page request and let offline page reads remain local-only.
      await activityService.trackActivity(userId, 'pagesRead', 1)
    }

    if (book.type === 'manga') {
      const pageRow = await this.bookRepo.getMangaPage(bookId, pageNum)

      if (!pageRow) {
        throw new AppError(
          404,
          ERROR_CODES.BOOK.MANGA_NOT_FOUND,
          'Manga page not found',
          { pageNum },
        )
      }

      let ocrBlocks = pageRow.ocrData ? JSON.parse(pageRow.ocrData) : null

      if (ocrBlocks === null && pageRow.imageUrl) {
        const ocrFlightKey = `ocr:${bookId}:${pageNum}:${config.isCustom ? `u:${userId}` : 'shared'}`
        ocrBlocks = await singleflight.do(ocrFlightKey, async () => {
          try {
            const cleanKey = pageRow.imageUrl.replace(/^\/?(api\/)?uploads\//i, '').replace(/^\//, '')
            const fileData = await storageService.getFile(cleanKey)

            if (!fileData)
              throw new Error('File not found')

            const fileBuffer = Buffer.from(fileData.buffer)
            let base64 = ''

            const ext = path.extname(cleanKey).toLowerCase()
            const isSupportedOCR = ['.jpg', '.jpeg', '.png', '.pdf'].includes(ext)
            const isTooLarge = fileBuffer.byteLength > 9.5 * 1024 * 1024

            if (!isSupportedOCR || isTooLarge) {
              const optimizedBuffer = await sharp(fileBuffer)
                .resize({ width: 3000, height: 4000, fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 80 })
                .toBuffer()
              base64 = optimizedBuffer.toString('base64')
            }
            else {
              base64 = fileBuffer.toString('base64')
            }

            const recognized = await recognizeMangaPage(
              userId,
              base64,
              bookLang,
              book.textDirection || undefined,
              config,
            )
            await this.bookRepo.updateMangaPageOcr(pageRow.id, JSON.stringify(recognized))

            return recognized
          }
          catch (e: unknown) {
            logger.error(e as Error, 'OCR Error:')

            return []
          }
        })
      }

      if (ocrBlocks && ocrBlocks.length > 0) {
        const { processedBlocks } = await runWorkerTask<{ processedBlocks: unknown[] }>('tokenizeOcrBlocks', { blocks: ocrBlocks, language: bookLang })
        ocrBlocks = processedBlocks
      }

      const imagePath = `/api/books/${bookId}/page/${pageNum}/image`

      return {
        bookId,
        pageNum,
        totalPages: book.totalPages,
        type: 'manga',
        imageUrl: imagePath,
        imageWidth: pageRow.imageWidth,
        imageHeight: pageRow.imageHeight,
        ocrBlocks: ocrBlocks || [],
        content: '',
      }
    }

    const cached = await this.bookRepo.getNlpCache(bookId, pageNum)

    if (cached) {
      try {
        const parsed = JSON.parse(decompressData(cached.data)) as PagePayload
        delete parsed.pageDictionary

        return {
          ...parsed,
          content: signBookAssetsInHtml(parsed.content, bookId),
        }
      }
      catch { }
    }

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
    }

    await this.bookRepo.upsertNlpCache(bookId, pageNum, JSON.stringify(payload))

    return {
      ...payload,
      content: signBookAssetsInHtml(payload.content, bookId),
    }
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

    if (book.type === 'manga') {
      const pageRow = await this.bookRepo.getMangaPageInfo(bookId, pageNum)
      const ocrBlocks = pageRow?.ocrData ? JSON.parse(pageRow.ocrData) : []

      if (ocrBlocks && ocrBlocks.length > 0) {
        const { uniqueWords: ocrWords } = await runWorkerTask<{ uniqueWords: string[] }>('tokenizeOcrBlocks', { blocks: ocrBlocks, language: bookLang })
        uniqueWords = ocrWords
      }
    }
    else {
      const cached = await this.bookRepo.getNlpCache(bookId, pageNum)

      if (cached) {
        const parsed = JSON.parse(decompressData(cached.data)) as PagePayload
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
