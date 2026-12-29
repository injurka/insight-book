import type { WordSelection } from '@injurka/insight-book-contracts'
import type { DatabaseExecutor } from '../db'
import type { UserDictItem } from '../types'
import type { DictionaryPageOptions } from '../types/dictionary-page'
import type { IDictionaryRepository } from './interfaces'
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm'
import { createEmptyCard } from 'ts-fsrs'
import { db } from '../db'
import { catalogDb } from '../db/catalog'
import { officialDecks, officialDeckWords } from '../db/catalog-schema'
import * as schema from '../db/schema'
import { AppError } from '../utils/errors'
import { dictionaryPageFilters } from './dictionary-page-filters'

type ImportedWord = typeof schema.userDictionary.$inferInsert
const importFields = ['transcription', 'translation', 'tags', 'difficulty', 'grammarNote', 'vocabularyNote'] as const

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

  async getCharacterCandidates(
    userId: number,
    targetLang: string,
    language: string,
    characters: string,
  ) {
    const words = schema.userDictionary
    const symbols = new Set([...characters].filter(char => /\p{Script=Han}/u.test(char) || /[\u2E80-\u2FFF\u31C0-\u31EF]/u.test(char)))

    if (!symbols.size)
      return []

    const pair = and(eq(words.userId, userId), eq(words.targetLanguage, targetLang), eq(words.language, language))
    const projection = { id: words.id, word: words.word }
    // A long GLOB class is expensive to evaluate for every row. Try a small
    // random sample first, then look for rare matches without sorting all hits.
    const sample = await db.select(projection).from(words).where(pair).orderBy(sql`random()`).limit(64)
    const matches = sample.filter(row => [...row.word].some(char => symbols.has(char)))

    if (matches.length || sample.length < 64)
      return matches.slice(0, 16)

    // GLOB metacharacters are all ASCII. Only CJK characters enter the class.
    const pattern = `*[${[...symbols].join('')}]*`

    return db.select(projection).from(words).where(and(pair, sql`${words.word} glob ${pattern}`)).limit(16)
  }

  async getWidgetMetadata(userId: number, targetLang: string) {
    const words = schema.userDictionary
    const links = schema.wordToDeck
    const where = and(eq(words.userId, userId), eq(words.targetLanguage, targetLang))
    const [languages, groups, pool] = await Promise.all([
      db.selectDistinct({ language: words.language }).from(words).where(where).orderBy(words.language),
      db.selectDistinct({ deckId: links.deckId, language: words.language, difficulty: words.difficulty })
        .from(words)
        .leftJoin(links, eq(words.id, links.wordId))
        .where(and(where, sql`${words.difficulty} <> ''`)),
      db.select({ id: words.id, word: words.word, translation: words.translation, language: words.language })
        .from(words)
        .where(and(where, sql`${words.translation} <> ''`))
        .orderBy(sql`random()`)
        .limit(300),
    ])

    return { languages: languages.map(row => row.language), groups, pool }
  }

  async getUserDictionaryPage(userId: number, targetLang: string, options: DictionaryPageOptions) {
    const base = and(eq(schema.userDictionary.userId, userId), eq(schema.userDictionary.targetLanguage, targetLang))
    const where = and(...dictionaryPageFilters(userId, targetLang, options))
    const table = schema.userDictionary
    const cursor = options.beforeUpdatedAt && options.beforeId
      ? sql`(${table.updatedAt}, ${table.id}) < (${options.beforeUpdatedAt}, ${options.beforeId})`
      : undefined
    const [words, counts, languages, deckCounts] = await Promise.all([
      db.query.userDictionary.findMany({
        where: and(where, cursor),
        with: { wordToDecks: true },
        orderBy: [desc(schema.userDictionary.updatedAt), desc(schema.userDictionary.id)],
        limit: options.limit,
        offset: cursor ? 0 : options.offset,
      }),
      db.select({ total: sql<number>`count(*)` }).from(schema.userDictionary).where(where),
      cursor ? [] : db.select({ language: schema.userDictionary.language, count: sql<number>`count(*)` }).from(schema.userDictionary).where(base).groupBy(schema.userDictionary.language),
      cursor
        ? []
        : db.select({ deckId: schema.wordToDeck.deckId, count: sql<number>`count(*)` })
            .from(schema.wordToDeck)
            .innerJoin(schema.userDictionary, eq(schema.wordToDeck.wordId, schema.userDictionary.id))
            .where(base)
            .groupBy(schema.wordToDeck.deckId),
    ])
    const total = counts[0]?.total || 0

    return {
      items: words.map(({ wordToDecks, ...word }) => ({ ...word, deckIds: wordToDecks.map(link => link.deckId) })),
      total,
      nextOffset: words.length && options.offset + words.length < total ? options.offset + words.length : null,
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
    })) as UserDictItem[]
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
    } as UserDictItem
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
  }, database: DatabaseExecutor = db): Promise<{ id: number, inserted: boolean }> {
    if (database === db)
      return db.transaction(tx => this.upsertWordToDictionary(data, tx))

    const emptyCard = createEmptyCard()

    const [inserted] = await database.insert(schema.userDictionary).values({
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
    }).onConflictDoNothing().returning({ id: schema.userDictionary.id })
    const words = schema.userDictionary
    const upserted = inserted ?? (await database.update(words).set({
      transcription: data.transcription,
      translation: data.translation,
      notes: data.notes,
      tags: data.tags,
      difficulty: data.difficulty,
      grammarNote: data.grammarNote,
      vocabularyNote: data.vocabularyNote,
      updatedAt: new Date().toISOString(),
    }).where(and(
      eq(words.userId, data.userId),
      eq(words.word, data.word),
      eq(words.language, data.language),
      eq(words.targetLanguage, data.targetLanguage),
    )).returning({ id: words.id }))[0]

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

    return { id: upserted.id, inserted: !!inserted }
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
    return dictionaryPageFilters(userId, targetLang, {
      language,
      decks: Array.isArray(deckId) ? deckId.join(',') : deckId?.toString(),
      difficulties: difficulty,
    })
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

  private wordSelection(userId: number, selection: WordSelection) {
    const words = schema.userDictionary

    if (Array.isArray(selection))
      return and(eq(words.userId, userId), inArray(words.id, selection))

    const { filter, excludedIds } = selection

    return and(...dictionaryPageFilters(userId, filter.targetLang, filter), excludedIds.length ? sql`${words.id} not in (select value from json_each(${JSON.stringify(excludedIds)}))` : undefined)
  }

  async bulkDeleteWords(userId: number, selection: WordSelection) {
    await db.delete(schema.userDictionary).where(this.wordSelection(userId, selection))
  }

  async bulkMoveWords(userId: number, selection: WordSelection, deckIds: number[] = []) {
    const where = this.wordSelection(userId, selection)
    const words = schema.userDictionary
    await db.transaction(async (tx) => {
      const decks = schema.dictDecks
      const valid = await tx.select({ id: decks.id }).from(decks).where(and(inArray(decks.id, deckIds), eq(decks.userId, userId), Array.isArray(selection) ? undefined : eq(decks.targetLanguage, selection.filter.targetLang)))

      if (valid.length !== new Set(deckIds).size)
        throw new AppError(400, 'Invalid deck selection')

      let after = 0

      while (true) {
        const batch = await tx.select({ id: words.id }).from(words).where(and(where, sql`${words.id} > ${after}`)).orderBy(words.id).limit(250)

        if (!batch.length)
          break

        after = batch[batch.length - 1].id
        await tx.delete(schema.wordToDeck).where(inArray(schema.wordToDeck.wordId, batch.map(word => word.id)))

        for (const deck of valid)
          await tx.insert(schema.wordToDeck).values(batch.map(word => ({ wordId: word.id, deckId: deck.id })))

        if (batch.length < 250)
          break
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

  async upsertClonedWords(input: ImportedWord[], deckId?: number, onInsert?: (count: number, tx: DatabaseExecutor) => Promise<void>) {
    const groups = new Map<string, Map<string, ImportedWord>>()

    for (const word of input) {
      const key = JSON.stringify([word.userId, word.language, word.targetLanguage])
      const group = groups.get(key) ?? new Map<string, ImportedWord>()
      groups.set(key, group)
      const existing = group.get(word.word)

      if (existing) {
        for (const field of importFields)
          existing[field] ||= word[field]
      }
      else {
        group.set(word.word, { ...word })
      }
    }

    const result = { added: 0, updated: 0, missing: [] as { id: number, word: string, updatedAt: string }[] }

    for (const group of groups.values()) {
      const rows = [...group.values()]

      for (let i = 0; i < rows.length; i += 40) {
        const batch = await db.transaction(async (tx) => {
          const chunk = await this.importChunk(tx, rows.slice(i, i + 40), deckId)

          if (chunk.added)
            await onInsert?.(chunk.added, tx)

          return chunk
        })
        result.added += batch.added
        result.updated += batch.updated
        result.missing.push(...batch.missing)
      }
    }

    return result
  }

  private async importChunk(tx: DatabaseExecutor, rows: ImportedWord[], deckId?: number) {
    const words = schema.userDictionary
    const { userId = 1, language = 'en', targetLanguage = 'ru' } = rows[0]
    const existing = await tx.select().from(words).where(and(
      eq(words.userId, userId),
      eq(words.language, language),
      eq(words.targetLanguage, targetLanguage),
      inArray(words.word, rows.map(row => row.word)),
    ))
    const byWord = new Map(existing.map(row => [row.word, row]))
    const changed: ImportedWord[] = []
    const updatedAt = new Date().toISOString()

    function fillMissingFields(merged: ImportedWord, row: ImportedWord) {
      for (const field of importFields) {
        if (!merged[field]?.trim() && row[field]?.trim())
          merged[field] = row[field]!
      }
    }

    for (const row of rows) {
      const current = byWord.get(row.word)

      if (!current) {
        changed.push({ ...row, updatedAt })
        continue
      }

      const merged = { ...current }

      fillMissingFields(merged, row)

      if (importFields.some(field => merged[field] !== current[field]))
        changed.push({ ...merged, updatedAt })
    }

    if (changed.length) {
      const saved = await tx.insert(words).values(changed).onConflictDoUpdate({
        target: [words.userId, words.word, words.language, words.targetLanguage],
        set: {
          transcription: sql`excluded.transcription`,
          translation: sql`excluded.translation`,
          tags: sql`excluded.tags`,
          difficulty: sql`excluded.difficulty`,
          grammarNote: sql`excluded.grammarNote`,
          vocabularyNote: sql`excluded.vocabularyNote`,
          updatedAt,
        },
      }).returning()

      for (const word of saved)
        byWord.set(word.word, word)
    }

    const cards = [...byWord.values()]

    if (deckId && cards.length)
      await tx.insert(schema.wordToDeck).values(cards.map(card => ({ wordId: card.id, deckId }))).onConflictDoNothing()

    const added = rows.length - existing.length

    return {
      added,
      updated: changed.length - added,
      missing: cards.filter(card => !card.translation?.trim()).map(({ id, word, updatedAt }) => ({ id, word, updatedAt })),
    }
  }

  async fillImportedWord(userId: number, card: { id: number, updatedAt: string }, value: { translation?: string, transcription?: string }) {
    const words = schema.userDictionary
    await db.update(words).set({
      translation: value.translation || undefined,
      transcription: value.transcription
        ? sql`case when trim(coalesce(${words.transcription}, '')) = '' then ${value.transcription} else ${words.transcription} end`
        : undefined,
      updatedAt: new Date().toISOString(),
    }).where(and(
      eq(words.id, card.id),
      eq(words.userId, userId),
      eq(words.updatedAt, card.updatedAt),
      sql`trim(coalesce(${words.translation}, '')) = ''`,
    ))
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
