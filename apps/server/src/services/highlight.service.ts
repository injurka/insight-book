import type { CreateHighlightDto } from '@injurka/insight-book-contracts'
import type { DatabaseExecutor } from '../db'
import type { IHighlightRepository } from '../repositories/interfaces'
import type { LlmAnalysis } from '../types'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import { bookRepository } from '../repositories/book.repository'
import { highlightRepository } from '../repositories/highlight.repository'
import { AppError } from '../utils/errors'
import { singleflight } from '../utils/singleflight'

export class HighlightService {
  constructor(private highlightRepo: IHighlightRepository = highlightRepository) {}
  async getHighlights(userId: number, bookId?: number) {
    return this.highlightRepo.findMany(userId, bookId)
  }

  async createOnce(userId: number, body: CreateHighlightDto, key: string | null) {
    if (!key)
      return { highlight: await this.createHighlight(userId, body), created: true }

    // Only the writer records a creation event. Concurrent callers share the row.
    let created = false
    const highlight = await singleflight.do(`highlight:${userId}:${key}`, () => db.transaction(async (tx) => {
      const existing = await this.highlightRepo.findCreation(userId, key, tx)

      if (existing) {
        if (!existing.highlight)
          throw new AppError(409, ERROR_CODES.HIGHLIGHT.DELETED, 'Highlight already deleted')

        return existing.highlight
      }

      const row = await this.createHighlight(userId, body, tx)
      await this.highlightRepo.recordCreation({ userId, key, highlightId: row.id }, tx)
      created = true

      return row
    }))

    if (highlight.bookId !== body.bookId)
      throw new AppError(409, ERROR_CODES.HIGHLIGHT.CREATION_CONFLICT, 'Highlight creation belongs to a different book')

    return { highlight, created }
  }

  async createHighlight(userId: number, body: CreateHighlightDto, database?: DatabaseExecutor) {
    const book = await bookRepository.findFirstBook(body.bookId, database)

    if (!book || (book.userId !== userId && !book.isPublic)) {
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')
    }

    return this.highlightRepo.create({
      userId,
      bookId: body.bookId,
      text: body.text,
      translation: body.translation,
      note: body.note,
      color: body.color ?? undefined,
      chapter: body.chapter,
      pageNum: body.pageNum,
      mangaAnchor: body.mangaAnchor,
      analysisData: body.analysisData,
    }, database)
  }

  async updateHighlight(id: number, userId: number, body: {
    text?: string
    translation?: string | null
    note?: string | null
    color?: string | null
    chapter?: string | null
    pageNum?: number
    analysisData?: LlmAnalysis | null
  }) {
    const updated = await this.highlightRepo.update(id, userId, {
      ...body,
      color: body.color ?? undefined,
    })

    if (!updated) {
      throw new AppError(404, ERROR_CODES.HIGHLIGHT.NOT_FOUND, 'Highlight not found')
    }

    return updated
  }

  async deleteHighlight(id: number, userId: number) {
    const isDeleted = await this.highlightRepo.delete(id, userId)

    if (!isDeleted) {
      throw new AppError(404, ERROR_CODES.HIGHLIGHT.NOT_FOUND, 'Highlight not found')
    }

    return { success: true }
  }
}

export const highlightService = new HighlightService()
