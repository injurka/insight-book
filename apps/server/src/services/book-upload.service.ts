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
import { checkBookLimit } from './limits.service'

// Leave room for the response within the 255-second HTTP idle timeout.
const MANGA_IMPORT_TIMEOUT_MS = 240_000

export class BookUploadService {
  private readonly imports = new Map<string, {
    userId: number
    saved: number
    total: number
    bookId?: number
    error?: Error
  }>()

  async getImport(userId: number, jobId: string) {
    const job = this.imports.get(jobId)

    if (!job || job.userId !== userId)
      throw new AppError(404, ERROR_CODES.BOOK.MANGA_NOT_FOUND, 'Import not found')

    if (job.error)
      throw job.error

    if (job.bookId)
      return { success: true, book: await bookRepository.findFirstBook(job.bookId) }

    return { jobId, saved: job.saved, total: job.total }
  }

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
    const filePath = path.join(BOOKS_PATH, `${crypto.randomUUID()}${extension}`)
    let bookId: number

    try {
      await Bun.write(filePath, file)

      if (background && worker === 'processCbz') {
        const jobId = crypto.randomUUID()
        const job = { userId, saved: 0, total: 0 }
        this.imports.set(jobId, job)
        void runWorkerTask<number>(
          worker,
          { filePath, filename, userId },
          15 * 60_000,
          (saved, total) => {
            Object.assign(job, { saved, total })
          },
        ).then((id) => {
          Object.assign(job, { bookId: id })
        }).catch(async (error) => {
          Object.assign(job, { error })
          await unlink(filePath).catch(() => {})
        }).finally(() => {
          setTimeout(() => this.imports.delete(jobId), 10 * 60_000).unref()
        })

        return { jobId, saved: 0, total: 0 }
      }

      const timeoutMs = worker === 'processCbz' ? MANGA_IMPORT_TIMEOUT_MS : undefined
      bookId = await runWorkerTask(worker, { filePath, filename, userId }, timeoutMs)
    }
    catch (err) {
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
    await appendMangaChapter(
      book,
      chapterTitle,
      files,
      { userId, request, method: 'POST', path: `/api/books/${id}/manga-chapter` },
    )

    const updatedBook = await bookRepository.findFirstBook(id)

    return { success: true, book: updatedBook }
  }
}

export const bookUploadService = new BookUploadService()
