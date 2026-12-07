import type { SQL } from 'drizzle-orm'
import type { DatabaseExecutor } from '../db'
import type { UserDictItem } from '../types'
import type { DictionaryPageOptions } from '../types/dictionary-page'
import type { IDictionaryRepository } from './interfaces'
import { and, desc, eq, inArray, lte, notInArray, or, sql } from 'drizzle-orm'
import { createEmptyCard } from 'ts-fsrs'
import { db } from '../db'
import { catalogDb } from '../db/catalog'
import { officialDecks, officialDeckWords } from '../db/catalog-schema'
import * as schema from '../db/schema'
import { AppError } from '../utils/errors'
import { dictionaryPageFilters } from './dictionary-page-filters'

export class DictionaryRepository implements IDictionaryRepository {
  async getUserDecks(userId: number, targetLang: string) {
    return await db.query.dictDecks.findMany({
      where: and(eq(schema.dictDecks.userId, userId), eq(schema.dictDecks.targetLanguage, targetLang)),
    })
  }

  async getDeck(deckId: number, userId: number) {
    return await db.query.dictDecks.findFirst({
      where: and(eq(schema.dictDecks.id, deckId), eq(schema.dictDecks.userId, userId)),
    })
  }

  async getDefaultDeck(
    userId: number,
    language: string,
    targetLang: string,
    database: DatabaseExecutor = db,
  ) {
    return await database.query.dictDecks.findFirst({
      where: and(eq(schema.dictDecks.userId, userId), eq(schema.dictDecks.language, language), eq(schema.dictDecks.targetLanguage, targetLang)),
    })
  }

  async createDeck(
    userId: number,
    name: string,
    language: string,
    targetLang: string,
    database: DatabaseExecutor = db,
  ) {
    const [newDeck] = await database.insert(schema.dictDecks).values({
      userId,
      name,
      language,
      targetLanguage: targetLang,
    }).returning()

    return newDeck
  }

  async updateDeck(deckId: number, userId: number, name: string) {
    return await db.update(schema.dictDecks)
      .set({ name })
      .where(and(eq(schema.dictDecks.id, deckId), eq(schema.dictDecks.userId, userId)))
      .returning({ id: schema.dictDecks.id })
  }

  async deleteDeck(deckId: number, userId: number) {
    return await db.delete(schema.dictDecks)
      .where(and(eq(schema.dictDecks.id, deckId), eq(schema.dictDecks.userId, userId)))
      .returning({ id: schema.dictDecks.id })
  }

  async getWordsInDeck(deckId: number) {
    return await db.select({ id: schema.wordToDeck.wordId })
      .from(schema.wordToDeck)
      .where(eq(schema.wordToDeck.deckId, deckId))
  }

  async deleteWords(wordIds: number[], userId: number) {
    if (wordIds.length > 0) {
      await db.delete(schema.userDictionary).where(and(inArray(schema.userDictionary.id, wordIds), eq(schema.userDictionary.userId, userId)))
    }
  }

  async getWordsWithOtherLinks(wordIds: number[], deckId: number) {
    if (wordIds.length === 0)
      return []

    return await db.selectDistinct({ id: schema.wordToDeck.wordId })
      .from(schema.wordToDeck)
      .where(and(inArray(schema.wordToDeck.wordId, wordIds), sql`${schema.wordToDeck.deckId} != ${deckId}`))
  }

  async getUserDictionaryPage(userId: number, targetLang: string, options: DictionaryPageOptions) {
    const base = and(eq(schema.userDictionary.userId, userId), eq(schema.userDictionary.targetLanguage, targetLang))
    const where = and(...dictionaryPageFilters(userId, targetLang, options))
    const [words, counts, languages, deckCounts] = await Promise.all([
      db.query.userDictionary.findMany({
        where,
        with: { wordToDecks: true },
        orderBy: [desc(schema.userDictionary.updatedAt), desc(schema.userDictionary.id)],
        limit: options.limit,
        offset: options.offset,
      }),
      db.select({ total: sql<number>`count(*)` }).from(schema.userDictionary).where(where),
      db.select({ language: schema.userDictionary.language, count: sql<number>`count(*)` }).from(schema.userDictionary).where(base).groupBy(schema.userDictionary.language),
      db.select({ deckId: schema.wordToDeck.deckId, count: sql<number>`count(*)` })
        .from(schema.wordToDeck)
        .innerJoin(schema.userDictionary, eq(schema.wordToDeck.wordId, schema.userDictionary.id))
        .where(base)
        .groupBy(schema.wordToDeck.deckId),
    ])
    const total = counts[0]?.total || 0

    return {
      items: words.map(({ wordToDecks, ...word }) => ({ ...word, deckIds: wordToDecks.map(link => link.deckId) })),
      total,
      nextOffset: options.offset + words.length < total ? options.offset + words.length : null,
      languages: languages.map(row => row.language),
      totalWords: languages.reduce((sum, row) => sum + row.count, 0),
      deckCounts,
    }
  }

  async getUserDictionary(userId: number, targetLang: string) {
    const words = await db.query.userDictionary.findMany({
      where: and(eq(schema.userDictionary.userId, userId), eq(schema.userDictionary.targetLanguage, targetLang)),
      with: {
        wordToDecks: true,
        encounters: {
          with: { book: { columns: { title: true } } },
        },
      },
      orderBy: [desc(schema.userDictionary.updatedAt)],
    })

    return words.map(w => ({
      ...w,
      deckIds: w.wordToDecks.map(wd => wd.deckId),
    })) as unknown as UserDictItem[]
  }

  async getWordFromUserDictionary(
    word: string,
    userId: number,
    targetLang: string,
    language?: string,
    database: DatabaseExecutor = db,
  ) {
    const items = await database.query.userDictionary.findMany({
      limit: 2,
      where: and(
        eq(schema.userDictionary.word, word),
        eq(schema.userDictionary.userId, userId),
        eq(schema.userDictionary.targetLanguage, targetLang),
        language ? eq(schema.userDictionary.language, language) : undefined,
      ),
      with: {
        wordToDecks: true,
        encounters: {
          with: { book: { columns: { title: true } } },
        },
      },
    })

    if (items.length > 1)
      throw new AppError(409, 'Source language is required for this word')

    const item = items[0]

    if (!item)
      return null

    return {
      ...item,
      deckIds: item.wordToDecks.map(wd => wd.deckId),
    } as unknown as UserDictItem
  }

  async getWordById(wordId: number, userId: number, database: DatabaseExecutor = db) {
    return await database.query.userDictionary.findFirst({
      where: and(eq(schema.userDictionary.id, wordId), eq(schema.userDictionary.userId, userId)),
    })
  }

  async upsertWordToDictionary(data: {
    userId: number
    word: string
    transcription?: string | null
    translation?: string | null
    language: string
    targetLanguage: string
    notes?: string | null
    tags?: string | null
    difficulty?: string | null
    grammarNote?: string | null
    vocabularyNote?: string | null
    deckIds: number[]
  }, database: DatabaseExecutor = db) {
    const emptyCard = createEmptyCard()

    const [upserted] = await database.insert(schema.userDictionary).values({
      userId: data.userId,
      word: data.word,
      transcription: data.transcription,
      translation: data.translation,
      language: data.language,
      targetLanguage: data.targetLanguage,
      notes: data.notes,
      tags: data.tags,
      difficulty: data.difficulty,
      grammarNote: data.grammarNote,
      vocabularyNote: data.vocabularyNote,

      state: emptyCard.state,
      due: emptyCard.due.toISOString(),
      stability: emptyCard.stability,
      difficultyFsrs: emptyCard.difficulty,
      scheduledDays: emptyCard.scheduled_days,
      reps: emptyCard.reps,
      lapses: emptyCard.lapses,
      lastReview: null,
      learningSteps: emptyCard.learning_steps ?? 0,

      updatedAt: new Date().toISOString(),
    }).onConflictDoUpdate({
      target: [schema.userDictionary.userId, schema.userDictionary.word, schema.userDictionary.language, schema.userDictionary.targetLanguage],
      set: {
        transcription: data.transcription,
        translation: data.translation,
        notes: data.notes,
        tags: data.tags,
        difficulty: data.difficulty,
        grammarNote: data.grammarNote,
        vocabularyNote: data.vocabularyNote,
        updatedAt: new Date().toISOString(),
      },
    }).returning({ id: schema.userDictionary.id })

    if (upserted) {
      const uniqueDeckIds = Array.from(new Set(data.deckIds))
      const ownedDeckIds = uniqueDeckIds.length > 0
        ? (await database.select({ id: schema.dictDecks.id })
            .from(schema.dictDecks)
            .where(and(eq(schema.dictDecks.userId, data.userId), inArray(schema.dictDecks.id, uniqueDeckIds))))
            .map(d => d.id)
        : []

      await database.transaction(async (tx) => {
        await tx.delete(schema.wordToDeck).where(eq(schema.wordToDeck.wordId, upserted.id))

        if (ownedDeckIds.length > 0) {
          const links = ownedDeckIds.map(did => ({
            wordId: upserted.id,
            deckId: did,
          }))
          await tx.insert(schema.wordToDeck).values(links)
        }
      })
    }

    return upserted
  }

  async upsertWordEncounter(
    userId: number,
    wordId: number,
    contextSentence: string,
    contextBookId?: number,
    database: DatabaseExecutor = db,
  ) {
    await database.insert(schema.wordEncounters).values({
      userId,
      wordId,
      bookId: contextBookId || null,
      sentence: contextSentence,
    }).onConflictDoNothing()
  }

  async removeFromUserDictionary(
    word: string,
    userId: number,
    targetLang: string,
    language?: string,
  ) {
    const entry = await this.getWordFromUserDictionary(
      word,
      userId,
      targetLang,
      language,
    )

    if (!entry)
      return

    // Resolve legacy requests first, then delete only the resolved row even if
    // another language is inserted between the lookup and this statement.
    await db.delete(schema.userDictionary).where(and(eq(schema.userDictionary.id, entry.id), eq(schema.userDictionary.userId, userId)))
  }

  private reviewFilters(
    userId: number,
    language: string | undefined,
    targetLang: string,
    deckId?: number | 'none' | (number | 'none')[],
    difficulty?: string,
  ) {
    const filters: SQL[] = [
      eq(schema.userDictionary.userId, userId),
      eq(schema.userDictionary.targetLanguage, targetLang),
    ]

    if (language && language !== 'all') {
      filters.push(eq(schema.userDictionary.language, language))
    }

    if (deckId === 'none') {
      filters.push(notInArray(schema.userDictionary.id, db.select({ id: schema.wordToDeck.wordId }).from(schema.wordToDeck)))
    }
    else if (Array.isArray(deckId)) {
      const hasNone = deckId.includes('none')
      const numericDeckIds = deckId.filter((id): id is number => typeof id === 'number')

      const deckConditions: SQL[] = []

      if (hasNone) {
        deckConditions.push(notInArray(schema.userDictionary.id, db.select({ id: schema.wordToDeck.wordId }).from(schema.wordToDeck)))
      }

      if (numericDeckIds.length > 0) {
        deckConditions.push(inArray(schema.userDictionary.id, db.select({ id: schema.wordToDeck.wordId }).from(schema.wordToDeck).where(inArray(schema.wordToDeck.deckId, numericDeckIds))))
      }

      if (deckConditions.length === 1) {
        filters.push(deckConditions[0])
      }
      else if (deckConditions.length > 1) {
        const combined = or(...deckConditions)

        if (combined)
          filters.push(combined)
      }
    }
    else if (deckId !== undefined) {
      filters.push(inArray(schema.userDictionary.id, db.select({ id: schema.wordToDeck.wordId }).from(schema.wordToDeck).where(eq(schema.wordToDeck.deckId, deckId))))
    }

    if (difficulty && difficulty !== 'all') {
      const levels = difficulty.split(',').filter(Boolean)
      const conditions: SQL[] = []

      if (levels.includes('none'))
        conditions.push(sql`${schema.userDictionary.difficulty} IS NULL OR ${schema.userDictionary.difficulty} = ''`)

      const named = levels.filter(level => level !== 'none')

      if (named.length)
        conditions.push(inArray(schema.userDictionary.difficulty, named))

      const combined = or(...conditions)

      if (combined)
        filters.push(combined)
    }

    return filters
  }

  async getReviewCount(
    userId: number,
    language: string | undefined,
    targetLang: string,
    deckId?: number | 'none' | (number | 'none')[],
    difficulty?: string,
  ) {
    const filters = this.reviewFilters(
      userId,
      language,
      targetLang,
      deckId,
      difficulty,
    )
    filters.push(lte(schema.userDictionary.due, new Date().toISOString()))
    const [result] = await db.select({ count: sql<number>`count(*)` })
      .from(schema.userDictionary)
      .where(and(...filters))

    return { count: Number(result?.count ?? 0) }
  }

  async getReviewQueue(
    userId: number,
    language: string | undefined,
    targetLang: string,
    mode: 'srs' | 'random' | 'deep_dive' | 'cram' = 'srs',
    deckId?: number | 'none' | (number | 'none')[],
    difficulty?: string,
  ) {
    const filters = this.reviewFilters(
      userId,
      language,
      targetLang,
      deckId,
      difficulty,
    )

    if (mode === 'srs') {
      const now = new Date().toISOString()
      filters.push(lte(schema.userDictionary.due, now))

      return await db.query.userDictionary.findMany({
        where: and(...filters),
        with: { encounters: true },
        orderBy: [schema.userDictionary.due],
        limit: 50,
      })
    }

    return await db.query.userDictionary.findMany({
      where: and(...filters),
      with: { encounters: true },
      orderBy: [sql`RANDOM()`],
      limit: mode === 'cram' ? 500 : 50,
    })
  }

  async updateWordSrs(wordId: number, data: Partial<typeof schema.userDictionary.$inferInsert>, database: DatabaseExecutor = db) {
    await database.update(schema.userDictionary).set(data).where(eq(schema.userDictionary.id, wordId))
  }

  async bulkDeleteWords(userId: number, wordIds: number[]) {
    await db.delete(schema.userDictionary).where(and(inArray(schema.userDictionary.id, wordIds), eq(schema.userDictionary.userId, userId)))
  }

  async bulkMoveWords(userId: number, wordIds: number[], deckIds?: number[]) {
    if (wordIds.length === 0)
      return

    const userWords = await db.select({ id: schema.userDictionary.id })
      .from(schema.userDictionary)
      .where(and(inArray(schema.userDictionary.id, wordIds), eq(schema.userDictionary.userId, userId)))

    const validWordIds = userWords.map(w => w.id)

    if (validWordIds.length === 0)
      return

    let validDeckIds: number[] = []

    if (deckIds && deckIds.length > 0) {
      const userDecks = await db.select({ id: schema.dictDecks.id })
        .from(schema.dictDecks)
        .where(and(inArray(schema.dictDecks.id, deckIds), eq(schema.dictDecks.userId, userId)))
      validDeckIds = userDecks.map(d => d.id)
    }

    await db.transaction(async (tx) => {
      await tx.delete(schema.wordToDeck).where(inArray(schema.wordToDeck.wordId, validWordIds))

      if (validDeckIds.length > 0) {
        const links = []

        for (const wordId of validWordIds) {
          for (const deckId of validDeckIds) {
            links.push({ wordId, deckId })
          }
        }

        const chunkSize = 250

        for (let i = 0; i < links.length; i += chunkSize) {
          const chunk = links.slice(i, i + chunkSize)
          await tx.insert(schema.wordToDeck).values(chunk).onConflictDoNothing()
        }
      }
    })
  }

  async getCatalogDecks() {
    return await catalogDb.select().from(officialDecks)
  }

  async getCatalogWords(deckId: number) {
    return await catalogDb.select().from(officialDeckWords).where(eq(officialDeckWords.deckId, deckId))
  }

  async getCatalogDeckById(deckId: number) {
    return await catalogDb.select().from(officialDecks).where(eq(officialDecks.id, deckId)).get()
  }

  async upsertClonedWords(userWords: (typeof schema.userDictionary.$inferInsert)[]) {
    const chunkSize = 50
    const upserted: { id: number }[] = []

    for (let i = 0; i < userWords.length; i += chunkSize) {
      const chunk = userWords.slice(i, i + chunkSize)
      const res = await db.insert(schema.userDictionary).values(chunk).onConflictDoUpdate({
        target: [schema.userDictionary.userId, schema.userDictionary.word, schema.userDictionary.language, schema.userDictionary.targetLanguage],
        set: {
          transcription: sql`excluded.transcription`,
          translation: sql`excluded.translation`,
          grammarNote: sql`excluded.grammarNote`,
          vocabularyNote: sql`excluded.vocabularyNote`,
          updatedAt: new Date().toISOString(),
        },
      }).returning({ id: schema.userDictionary.id })
      upserted.push(...res)
    }

    return upserted
  }

  async linkWordsToDeck(links: (typeof schema.wordToDeck.$inferInsert)[]) {
    const chunkSize = 250

    for (let i = 0; i < links.length; i += chunkSize) {
      const chunk = links.slice(i, i + chunkSize)
      await db.insert(schema.wordToDeck).values(chunk).onConflictDoNothing()
    }
  }

  async getCustomPrompts(userId: number) {
    return await db.select().from(schema.customPrompts).where(eq(schema.customPrompts.userId, userId))
  }

  async getCustomPromptById(id: number, userId: number) {
    const [dbPrompt] = await db
      .select()
      .from(schema.customPrompts)
      .where(and(eq(schema.customPrompts.id, id), eq(schema.customPrompts.userId, userId)))

    return dbPrompt
  }

  async createCustomPrompt(userId: number, name: string, prompt: string) {
    const [newPrompt] = await db
      .insert(schema.customPrompts)
      .values({ userId, name, prompt })
      .returning()

    return newPrompt
  }

  async updateCustomPrompt(id: number, userId: number, updateData: Partial<typeof schema.customPrompts.$inferInsert>) {
    const [updatedPrompt] = await db
      .update(schema.customPrompts)
      .set({ ...updateData, updatedAt: sql`(datetime('now'))` })
      .where(and(eq(schema.customPrompts.id, id), eq(schema.customPrompts.userId, userId)))
      .returning()

    return updatedPrompt
  }

  async deleteCustomPrompt(id: number, userId: number) {
    const [deletedPrompt] = await db
      .delete(schema.customPrompts)
      .where(and(eq(schema.customPrompts.id, id), eq(schema.customPrompts.userId, userId)))
      .returning()

    return deletedPrompt
  }
}

export const dictionaryRepository = new DictionaryRepository()
