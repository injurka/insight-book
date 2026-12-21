import { unlink } from 'node:fs/promises'
import path from 'node:path'
import { normalizeLanguageCode } from '~/utils/helpers'
import { BOOKS_PATH, MAX_REQUEST_BODY_SIZE, MAX_REQUEST_BODY_SIZE_MB } from '../config'
import { ERROR_CODES } from '../constants/error-codes'
import { bookRepository } from '../repositories/book.repository'
import { AppError } from '../utils/errors'
import { commitOnce } from '../utils/idempotency'
import { runWorkerTask } from '../workers/worker-client'
import { unreadableBook } from './book-parsers/book-parser.utils'
import { resolveBookUploadFormat } from './book-upload-format'
import { observeImport, queueImport, recordImport, recordWorkerFailure } from './import-diagnostics'
import { checkBookLimit } from './limits.service'
import { appendImport, beginImport, importStatus } from './manga-import.service'

export class BookUploadService {
  async uploadBook(userId: number, file: File, background = false) {
    await checkBookLimit(userId)

    if (file.size === 0)
      throw unreadableBook('The uploaded file is empty')

    if (file.size > MAX_REQUEST_BODY_SIZE) {
      throw new AppError(
        413,
        ERROR_CODES.BOOK.FILE_TOO_LARGE,
        `File size exceeds the ${MAX_REQUEST_BODY_SIZE_MB} MB limit`,
        { maxMb: MAX_REQUEST_BODY_SIZE_MB, sizeMb: (file.size / 1024 / 1024).toFixed(2) },
      )
    }

    const format = await resolveBookUploadFormat(file)

    if (!format) {
      throw new AppError(400, ERROR_CODES.BOOK.INVALID_FILE_TYPE, 'Supported formats: .epub, .fb2, .docx, .txt, .md, .srt, .vtt, .ass, .html, .pdf, .mobi, .azw3, .cbz, .cbr, .zip, .rar')
    }

    const { extension, filename, worker } = format

    if (worker === 'processCbz') {
      const { jobId } = await beginImport(userId, filename, file.size)
      await appendImport(
        userId,
        jobId,
        0,
        file,
        background ? 'background' : 'sync',
      )

      if (!background)
        return importStatus(userId, jobId)

      return { jobId, saved: 0, total: 0 }
    }

    const job = { id: crypto.randomUUID(), kind: 'book' } as const
    const filePath = path.join(BOOKS_PATH, `${job.id}${extension}`)
    await recordImport(job, 'upload', { format: extension.slice(1), size: file.size, received: file.size, started: Date.now() })
    let bookId: number

    try {
      await Bun.write(filePath, file)

      await queueImport(job)
      bookId = await runWorkerTask(worker, { filePath, filename, userId, importId: job.id })
    }
    catch (err) {
      await recordWorkerFailure(job, err)
      await unlink(filePath).catch(() => {})
      throw err
    }

    const book = await bookRepository.findFirstBook(bookId)

    return { success: true, book }
  }

  async createCustomBook(userId: number, body: { title: string, text: string, targetLang: string, author?: string | null, collection?: string | null, coverBase64?: string, type?: string, language?: string }, request: Request) {
    return commitOnce({ userId, request, method: 'POST', path: '/api/books/custom' }, async (tx) => {
      await checkBookLimit(userId)

      const safeName = `${crypto.randomUUID()}_custom_manga`
      const filePath = path.join(BOOKS_PATH, safeName)

      const insertedBook = await bookRepository.createCustomBookWithProgress({
        userId,
        type: body.type,
        title: body.title,
        author: body.author || null,
        filePath,
        language: body.language ? normalizeLanguageCode(body.language) : 'en',
        totalPages: 0,
        toc: '[]',
      }, userId, tx)

      return { success: true, book: insertedBook }
    })
  }

  async appendMangaChapter(
    id: number,
    userId: number,
    chapterTitle: string,
    files: File[],
    request: Request,
  ) {
    if (!files.length)
      throw new AppError(400, ERROR_CODES.BOOK.FILE_REQUIRED, 'Files are required')

    const book = await bookRepository.findFirstBook(id)

    if (!book || book.userId !== userId)
      throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied to book')

    if (book.type !== 'manga')
      throw new AppError(400, ERROR_CODES.BOOK.MANGA_NOT_FOUND, 'The book is not a manga')

    const { appendMangaChapter } = await import('./book-parsers/manga.service')
    await observeImport('chapter', {
      bookId: id,
      size: files.reduce((sum, file) => sum + file.size, 0),
      total: files.length,
    }, () => appendMangaChapter(
      book,
      chapterTitle,
      files,
      { userId, request, method: 'POST', path: `/api/books/${id}/manga-chapter` },
    ))

    const updatedBook = await bookRepository.findFirstBook(id)

    return { success: true, book: updatedBook }
  }
}

export const bookUploadService = new BookUploadService()
