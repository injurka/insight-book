import type { SQL } from 'drizzle-orm'
import type { DatabaseExecutor } from '../db'
import type { IBookRepository } from './interfaces'
import { normalizeBookSearch } from '@injurka/insight-book-language-utils'
import { and, desc, eq, exists, getTableColumns, inArray, isNotNull, like, ne, or, sql } from 'drizzle-orm'
import { getAiConfig } from '~/utils/ai-config'
import { compressData, decompressData } from '~/utils/compression'
import { isOldFormatAnalysis, normalizeLanguageCode } from '~/utils/helpers'
import { logger } from '~/utils/logger'
import { mangaOcrVersion } from '~/utils/manga-ocr-version'
import { db } from '../db'
import { bookSearchFields } from '../db/book-search'
import * as schema from '../db/schema'

function editableRevision(id: number, userId: number, revision: number) {
  const { books } = schema

  return and(
    eq(books.id, id),
    eq(books.userId, userId),
    eq(books.reviewRevision, revision),
    eq(books.isPublic, false),
    ne(books.publicStatus, 'public'),
  )
}

export class BookRepository implements IBookRepository {
  buildPublicConditions(tag: string | null, search: string | null, language: string | null): (SQL | undefined)[] {
    const conditions: (SQL | undefined)[] = [eq(schema.books.isPublic, true)]

    if (tag) {
      conditions.push(like(schema.bookStats.tags, `%${tag}%`))
    }

    const term = normalizeBookSearch(search)

    if (term) {
      conditions.push(or(sql`instr(coalesce(${schema.books.searchTitle}, lower(${schema.books.title})), ${term}) > 0`, sql`instr(coalesce(${schema.books.searchAuthor}, lower(${schema.books.author})), ${term}) > 0`))
    }

    if (language) {
      conditions.push(eq(schema.books.language, language))
    }

    return conditions
  }

  async getPublicLanguages() {
    const rows = await db.selectDistinct({ language: schema.books.language })
      .from(schema.books)
      .where(eq(schema.books.isPublic, true))
      .orderBy(schema.books.language)

    return rows.map(row => row.language).filter(language => !!language)
  }

  async getPublicBooksBaseQuery(page: number, limit: number, conditions: (SQL | undefined)[]) {
    // Не тащим тяжёлые toc, posDistribution и topWords в ответ каталога — они нужны только в /api/books/:id/info
    const {
      toc: _toc,
      searchTitle: _searchTitle,
      searchAuthor: _searchAuthor,
      reviewRevision: _reviewRevision,
      ...bookColumns
    } = getTableColumns(schema.books)
    const { posDistribution: _posDistribution, topWords: _topWords, ...statsColumns } = getTableColumns(schema.bookStats)

    return db.select({
      book: bookColumns,
      stats: statsColumns,
    })
      .from(schema.books)
      .leftJoin(schema.bookStats, eq(schema.books.id, schema.bookStats.bookId))
      .where(and(...conditions))
      .orderBy(desc(schema.books.createdAt), desc(schema.books.id))
      .limit(limit)
      .offset((page - 1) * limit)
  }

  async countPublicBooks(conditions: (SQL | undefined)[]) {
    const res = await db.select({ count: sql<number>`count(*)` })
      .from(schema.books)
      .leftJoin(schema.bookStats, eq(schema.books.id, schema.bookStats.bookId))
      .where(and(...conditions))
      .get()

    return res?.count || 0
  }

  async getLlmCounts(bookIds: number[], targetLang: string) {
    if (bookIds.length === 0)
      return []

    return db.select({
      bookId: schema.bookLlmCache.bookId,
      count: sql<number>`count(*)`.mapWith(Number),
    })
      .from(schema.bookLlmCache)
      .innerJoin(schema.llmCache, eq(schema.bookLlmCache.sentenceHash, schema.llmCache.sentenceHash))
      .where(and(inArray(schema.bookLlmCache.bookId, bookIds), eq(schema.llmCache.targetLanguage, targetLang)))
      .groupBy(schema.bookLlmCache.bookId)
  }

  async getAllBookLlmCache(id: number, targetLang: string, language: string) {
    const rows = await db.select({
      sentenceHash: schema.llmCache.sentenceHash,
      sentence: schema.llmCache.sentence,
      analysis: schema.llmCache.analysis,
    })
      .from(schema.bookLlmCache)
      .innerJoin(schema.llmCache, eq(schema.bookLlmCache.sentenceHash, schema.llmCache.sentenceHash))
      .where(and(eq(schema.bookLlmCache.bookId, id), eq(schema.llmCache.language, language), eq(schema.llmCache.targetLanguage, targetLang)))

    const validResults: { sentenceHash: string, sentence: string, analysis: unknown }[] = []

    for (const r of rows) {
      try {
        const decompressed = decompressData(r.analysis)
        const parsed = JSON.parse(decompressed)

        if (!isOldFormatAnalysis(parsed)) {
          validResults.push({
            sentenceHash: r.sentenceHash,
            sentence: r.sentence,
            analysis: parsed,
          })
        }
      }
      catch (e) {
        logger.warn({ err: e, hash: r.sentenceHash }, '[BookRepository] Failed to decompress/parse cache item in getAllBookLlmCache')
      }
    }

    return validResults
  }

  async getUserBooks(userId: number) {
    return db.query.books.findMany({
      where: or(eq(schema.books.userId, userId), and(eq(schema.books.isPublic, true), exists(db.select({ one: sql`1` })
        .from(schema.readingProgress)
        .where(and(eq(schema.readingProgress.bookId, schema.books.id), eq(schema.readingProgress.userId, userId)))))),
      columns: { toc: false, searchTitle: false, searchAuthor: false, reviewRevision: false },
      with: { progresses: { where: eq(schema.readingProgress.userId, userId), limit: 1 } },
      orderBy: [desc(schema.books.updatedAt)],
    })
  }

  async getBookById(id: number, userId: number | null) {
    let condition

    if (userId) {
      condition = and(eq(schema.books.id, id), or(eq(schema.books.userId, userId), eq(schema.books.isPublic, true)))
    }
    else {
      condition = and(eq(schema.books.id, id), eq(schema.books.isPublic, true))
    }

    return db.query.books.findFirst({
      where: condition,
      columns: { searchTitle: false, searchAuthor: false, reviewRevision: false },
      with: {
        progresses: userId ? { where: eq(schema.readingProgress.userId, userId), limit: 1 } : undefined,
        stats: true,
      },
    })
  }

  async getBookAnalysesCounts(id: number, targetLang: string) {
    const [sentencesCountRes, wordsCountRes, ttsCountRes] = await Promise.all([
      db.select({ count: sql<number>`count(*)` })
        .from(schema.bookLlmCache)
        .innerJoin(schema.llmCache, eq(schema.bookLlmCache.sentenceHash, schema.llmCache.sentenceHash))
        .where(and(eq(schema.bookLlmCache.bookId, id), eq(schema.bookLlmCache.type, 'sentence'), eq(schema.llmCache.targetLanguage, targetLang)))
        .get(),
      db.select({ count: sql<number>`count(*)` })
        .from(schema.bookLlmCache)
        .innerJoin(schema.llmCache, eq(schema.bookLlmCache.sentenceHash, schema.llmCache.sentenceHash))
        .where(and(eq(schema.bookLlmCache.bookId, id), eq(schema.bookLlmCache.type, 'word'), eq(schema.llmCache.targetLanguage, targetLang)))
        .get(),
      db.select({ count: sql<number>`count(*)` })
        .from(schema.bookTtsCache)
        .where(eq(schema.bookTtsCache.bookId, id))
        .get(),
    ])

    return { sentencesCountRes, wordsCountRes, ttsCountRes }
  }

  async cacheTranslationStatus(rows: { sentenceHash: string, analysis: Buffer, translated: boolean }[]) {
    const cache = schema.llmCache

    for (let i = 0; i < rows.length; i += 50) {
      const updates = rows.slice(i, i + 50).map(row => db.update(cache)
        .set({ hasTranslation: row.translated })
        .where(and(eq(cache.sentenceHash, row.sentenceHash), eq(cache.analysis, row.analysis))))
      const [first, ...rest] = updates
      await db.batch([first, ...rest])
    }
  }

  async getBookSentenceAnalyses(id: number, language: string, targetLanguage: string) {
    const cache = schema.llmCache

    return db.select({
      sentenceHash: cache.sentenceHash,
      hasTranslation: cache.hasTranslation,
      analysis: sql<Buffer | null>`case when ${cache.hasTranslation} is null then ${cache.analysis} end`.mapWith((value: Uint8Array | null): Buffer | null => value === null ? null : Buffer.from(value)),
    })
      .from(schema.bookLlmCache)
      .innerJoin(schema.llmCache, eq(schema.bookLlmCache.sentenceHash, schema.llmCache.sentenceHash))
      .where(and(
        eq(schema.bookLlmCache.bookId, id),
        eq(schema.bookLlmCache.type, 'sentence'),
        eq(schema.llmCache.language, language),
        eq(schema.llmCache.targetLanguage, targetLanguage),
      ))
  }

  async getMangaPagesCount(id: number, version: string) {
    return db.select({ count: sql<number>`count(*)` })
      .from(schema.mangaPages)
      .where(and(eq(schema.mangaPages.bookId, id), eq(schema.mangaPages.ocrVersion, version), isNotNull(schema.mangaPages.ocrData)))
      .get()
  }

  async getTokenizedPagesCount(id: number) {
    return db.select({ count: sql<number>`count(*)` })
      .from(schema.nlpCache)
      .innerJoin(schema.bookPages, and(eq(schema.bookPages.bookId, schema.nlpCache.bookId), eq(schema.bookPages.pageNum, schema.nlpCache.pageNum)))
      .where(eq(schema.nlpCache.bookId, id))
      .get()
  }

  async findFirstBook(id: number, database: DatabaseExecutor = db) {
    return database.query.books.findFirst({ where: eq(schema.books.id, id) })
  }

  async findReadingProgress(bookId: number, userId: number, database: DatabaseExecutor) {
    const { readingProgress } = schema

    return database.query.readingProgress.findFirst({
      where: and(eq(readingProgress.bookId, bookId), eq(readingProgress.userId, userId)),
    })
  }

  async startReadingProgress(bookId: number, userId: number) {
    return db.insert(schema.readingProgress).values({
      bookId,
      userId,
      currentPage: 1,
      status: 'reading',
      isFavorite: false,
      collection: null,
      updatedAt: new Date().toISOString(),
    }).onConflictDoNothing()
  }

  async saveAnalyzedStats(source: typeof schema.books.$inferSelect, data: Partial<typeof schema.bookStats.$inferInsert>) {
    return db.transaction(async (tx) => {
      const { books } = schema
      const current = await tx.select({ id: books.id }).from(books).where(and(editableRevision(source.id, source.userId, source.reviewRevision), eq(books.language, source.language))).get()

      if (!current)
        return false

      await this.upsertBookStats(source.id, data, tx)

      return true
    })
  }

  async upsertBookStats(bookId: number, data: Partial<typeof schema.bookStats.$inferInsert>, database?: DatabaseExecutor): Promise<void> {
    if (!database)
      return db.transaction(tx => this.upsertBookStats(bookId, data, tx))

    await database.insert(schema.bookStats).values({
      bookId,
      ...data,
    }).onConflictDoUpdate({
      target: schema.bookStats.bookId,
      set: data,
    })

    if (data.description !== undefined || data.difficulty !== undefined || data.tags !== undefined) {
      await database.update(schema.books).set({ reviewRevision: sql`${schema.books.reviewRevision} + 1` }).where(eq(schema.books.id, bookId))
    }
  }

  async getBookStats(bookId: number, database: DatabaseExecutor = db) {
    return database.query.bookStats.findFirst({ where: eq(schema.bookStats.bookId, bookId) })
  }

  async updateBook(book: typeof schema.books.$inferSelect, data: Partial<typeof schema.books.$inferInsert>, tx: DatabaseExecutor) {
    const [updated] = await tx.update(schema.books).set({
      ...data,
      ...bookSearchFields(data),
      reviewRevision: book.reviewRevision + 1,
      updatedAt: new Date().toISOString(),
    }).where(editableRevision(book.id, book.userId, book.reviewRevision)).returning({ id: schema.books.id })

    if (updated && data.language && data.language !== book.language) {
      await tx.delete(schema.nlpCache).where(eq(schema.nlpCache.bookId, book.id))
      // Explicitly edited descriptions, labels and tags belong to the user.
      await tx.update(schema.bookStats).set({
        totalChars: 0,
        uniqueChars: 0,
        totalSentences: 0,
        totalWords: 0,
        posDistribution: null,
        topWords: null,
        lexicalDiversity: null,
      }).where(eq(schema.bookStats.bookId, book.id))
    }

    return updated
  }

  async upsertReadingProgress(
    bookId: number,
    userId: number,
    payload: Partial<typeof schema.readingProgress.$inferInsert>,
    database: DatabaseExecutor = db,
  ) {
    // Database defaults apply only on insert. Drizzle skips undefined update
    // columns, while explicit false and null still clear a favorite or folder.
    const values = {
      currentPage: payload.currentPage,
      status: payload.status,
      isFavorite: payload.isFavorite,
      collection: payload.collection,
      updatedAt: new Date().toISOString(),
    }

    return database.insert(schema.readingProgress).values({
      bookId,
      userId,
      ...values,
    }).onConflictDoUpdate({
      target: [schema.readingProgress.bookId, schema.readingProgress.userId],
      set: values,
    })
  }

  /**
   * Source EPUB pages are immutable. Replacements have new ids, while
   * re-recognition of a manga page changes its OCR revision.
   */
  async getCoveragePages(bookId: number, manga: boolean) {
    if (!manga) {
      const pages = schema.bookPages

      return db.select({ id: pages.id, revision: sql<string>`''` }).from(pages).where(eq(pages.bookId, bookId))
    }

    const book = await this.getBookForPage(bookId)

    if (!book)
      return []

    const pages = schema.mangaPages
    const version = mangaOcrVersion(book, getAiConfig().ocr)

    return db.select({ id: pages.id, revision: sql<string>`${pages.ocrVersion} || ':' || coalesce(${pages.ocrRevision}, '')` })
      .from(pages)
      .where(and(eq(pages.bookId, bookId), eq(pages.ocrVersion, version), isNotNull(pages.ocrData)))
  }

  async getCoverageContent(bookId: number, manga: boolean, ids: number[]) {
    const pages = manga ? schema.mangaPages : schema.bookPages

    return db.select({ id: pages.id, content: manga ? schema.mangaPages.ocrData : schema.bookPages.content })
      .from(pages)
      .where(and(eq(pages.bookId, bookId), inArray(pages.id, ids)))
  }

  async getBookPages(bookId: number) {
    return db.select({ content: schema.bookPages.content }).from(schema.bookPages).where(eq(schema.bookPages.bookId, bookId)).orderBy(schema.bookPages.pageNum)
  }

  async getMangaOcrPages(bookId: number) {
    const book = await this.getBookForPage(bookId)

    if (!book)
      return []

    const version = mangaOcrVersion(book, getAiConfig().ocr)

    return db.select({ content: schema.mangaPages.ocrData, pageNum: schema.mangaPages.pageNum })
      .from(schema.mangaPages)
      .where(and(eq(schema.mangaPages.bookId, bookId), eq(schema.mangaPages.ocrVersion, version), isNotNull(schema.mangaPages.ocrData)))
      .orderBy(schema.mangaPages.pageNum)
  }

  async getOldBookForCover(id: number) {
    return db.query.books.findFirst({
      where: eq(schema.books.id, id),
      columns: {
        coverUrl: true,
        userId: true,
        reviewRevision: true,
        publicStatus: true,
        isPublic: true,
      },
    })
  }

  async updateCoverUrl(id: number, coverUrl: string, previous: { userId: number, reviewRevision: number }) {
    const [updated] = await db.update(schema.books)
      .set({ coverUrl, reviewRevision: previous.reviewRevision + 1 })
      .where(editableRevision(id, previous.userId, previous.reviewRevision))
      .returning({ id: schema.books.id })

    return updated
  }

  async createCustomBookWithProgress(data: typeof schema.books.$inferInsert, userId: number, tx: DatabaseExecutor) {
    const [book] = await tx.insert(schema.books).values({ ...data, ...bookSearchFields({ ...data, author: data.author ?? null }) }).returning()
    await tx.insert(schema.readingProgress).values({
      bookId: book.id,
      userId,
      currentPage: 1,
    }).onConflictDoNothing()

    return book
  }

  async getBookForDeletion(id: number) {
    return db.query.books.findFirst({
      where: eq(schema.books.id, id),
      columns: {
        filePath: true,
        coverUrl: true,
        userId: true,
        isPublic: true,
        publicStatus: true,
        reviewRevision: true,
      },
    })
  }

  async removeFromLibrary(bookId: number, userId: number) {
    await db.transaction(async (tx) => {
      await tx.delete(schema.readingProgress).where(and(eq(schema.readingProgress.bookId, bookId), eq(schema.readingProgress.userId, userId)))
      await tx.delete(schema.wordEncounters).where(and(eq(schema.wordEncounters.bookId, bookId), eq(schema.wordEncounters.userId, userId)))
    })
  }

  async deleteBook(id: number, userId: number, revision: number) {
    const { books } = schema
    const [deleted] = await db.delete(books).where(editableRevision(id, userId, revision)).returning({ id: books.id })

    return deleted
  }

  async getBookToc(id: number) {
    return db.query.books.findFirst({ where: eq(schema.books.id, id), columns: { toc: true, userId: true, isPublic: true } })
  }

  async getBookForPage(id: number) {
    return db.select({
      totalPages: schema.books.totalPages,
      language: schema.books.language,
      type: schema.books.type,
      userId: schema.books.userId,
      isPublic: schema.books.isPublic,
      textDirection: schema.books.textDirection,
    })
      .from(schema.books)
      .where(eq(schema.books.id, id))
      .get()
  }

  async getMangaPage(bookId: number, pageNum: number) {
    return db.select().from(schema.mangaPages).where(and(eq(schema.mangaPages.bookId, bookId), eq(schema.mangaPages.pageNum, pageNum))).get()
  }

  async updateMangaPageOcr(
    id: number,
    ocrData: string,
    ocrVersion: string,
    ocrRevision: string,
  ) {
    return db.update(schema.mangaPages).set({ ocrData, ocrVersion, ocrRevision }).where(eq(schema.mangaPages.id, id))
  }

  async getNlpCache(bookId: number, pageNum: number) {
    return db.query.nlpCache.findFirst({
      where: and(eq(schema.nlpCache.bookId, bookId), eq(schema.nlpCache.pageNum, pageNum)),
    })
  }

  async getBookPageContent(bookId: number, pageNum: number) {
    return db.select({ content: schema.bookPages.content }).from(schema.bookPages).where(and(eq(schema.bookPages.bookId, bookId), eq(schema.bookPages.pageNum, pageNum))).get()
  }

  async upsertNlpCache(
    bookId: number,
    pageNum: number,
    data: string,
    language: string,
  ) {
    const compressed = compressData(data)

    return db.transaction(async (tx) => {
      const current = await tx.select({ language: schema.books.language }).from(schema.books).where(eq(schema.books.id, bookId)).get()

      if (!current || normalizeLanguageCode(current.language) !== language)
        return false

      await tx.insert(schema.nlpCache)
        .values({ bookId, pageNum, data: compressed })
        .onConflictDoUpdate({
          target: [schema.nlpCache.bookId, schema.nlpCache.pageNum],
          set: { data: compressed },
        })

      return true
    })
  }

  async getBookLangAndType(id: number) {
    return db.query.books.findFirst({
      where: eq(schema.books.id, id),
      columns: {
        language: true,
        type: true,
        userId: true,
        isPublic: true,
        textDirection: true,
      },
    })
  }

  async getMangaPageInfo(bookId: number, pageNum: number) {
    return db.query.mangaPages.findFirst({
      where: and(eq(schema.mangaPages.bookId, bookId), eq(schema.mangaPages.pageNum, pageNum)),
    })
  }

  async getBookPageInfo(bookId: number, pageNum: number) {
    return db.query.bookPages.findFirst({
      where: and(eq(schema.bookPages.bookId, bookId), eq(schema.bookPages.pageNum, pageNum)),
    })
  }

  async getBookUserIdAndPublic(id: number) {
    return db.query.books.findFirst({ where: eq(schema.books.id, id), columns: { id: true, userId: true, isPublic: true } })
  }

  async getBookLanguage(id: number) {
    return db.query.books.findFirst({ where: eq(schema.books.id, id), columns: { language: true, userId: true, isPublic: true } })
  }

  async getUserRole(userId: number) {
    return db.query.users.findFirst({ where: eq(schema.users.id, userId), columns: { role: true } })
  }

  async getMangaPageMetadata(bookId: number, pageNum: number) {
    const {
      imageUrl,
      imageWidth,
      imageHeight,
      ocrVersion,
      ocrRevision,
    } = schema.mangaPages

    return db.select({
      imageUrl,
      imageWidth,
      imageHeight,
      ocrVersion,
      ocrRevision,
    })
      .from(schema.mangaPages)
      .where(and(eq(schema.mangaPages.bookId, bookId), eq(schema.mangaPages.pageNum, pageNum)))
      .get()
  }

  async count() {
    const result = await db.select({ count: sql<number>`count(*)` })
      .from(schema.books)
      .get()

    return result?.count || 0
  }

  async countPendingPublic() {
    const result = await db.select({ count: sql<number>`count(*)` })
      .from(schema.books)
      .where(and(eq(schema.books.publicStatus, 'pending'), eq(schema.books.isPublic, false)))
      .get()

    return result?.count || 0
  }

  async findPendingPublic() {
    return db.query.books.findMany({
      where: and(eq(schema.books.publicStatus, 'pending'), eq(schema.books.isPublic, false)),
      with: {
        user: {
          columns: {
            id: true,
            username: true,
            email: true,
            role: true,
            avatarUrl: true,
            subscriptionTier: true,
            createdAt: true,
          },
        },
      },
      orderBy: [desc(schema.books.createdAt)],
    })
  }

  async findPublicBooks(opts?: { page?: number, limit?: number, search?: string }) {
    const page = Math.max(1, opts?.page || 1)
    const limit = Math.max(1, Math.min(100, opts?.limit || 20))
    const offset = (page - 1) * limit

    const conditions: (SQL | undefined)[] = [eq(schema.books.isPublic, true)]

    if (opts?.search) {
      conditions.push(or(like(schema.books.title, `%${opts.search}%`), like(schema.books.author, `%${opts.search}%`)))
    }

    const where = and(...conditions)

    const [books, totalResult] = await Promise.all([
      db.query.books.findMany({
        where,
        with: {
          user: {
            columns: {
              id: true,
              username: true,
              email: true,
              role: true,
              avatarUrl: true,
              subscriptionTier: true,
              createdAt: true,
            },
          },
        },
        columns: { toc: false },
        orderBy: [desc(schema.books.createdAt)],
        limit,
        offset,
      }),
      db.select({ count: sql<number>`count(*)` })
        .from(schema.books)
        .where(where)
        .get(),
    ])

    return {
      data: books,
      total: totalResult?.count || 0,
      page,
      limit,
    }
  }
}

export const bookRepository = new BookRepository()
