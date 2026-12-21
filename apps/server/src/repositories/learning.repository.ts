import type { LearningRecord } from '@injurka/insight-book-contracts'
import { and, desc, eq, or } from 'drizzle-orm'
import { db } from '../db'
import { books, highlights, learningRecords, userDictionary } from '../db/schema'

interface RecordKey {
  userId: number
  plugin: string
  targetLanguage: string
}

function recordFilter({ userId, plugin, targetLanguage }: RecordKey) {
  return and(eq(learningRecords.userId, userId), eq(learningRecords.plugin, plugin), eq(learningRecords.targetLanguage, targetLanguage))
}

export const learningRepository = {
  async read(key: RecordKey) {
    return await db.query.learningRecords.findFirst({
      where: recordFilter(key),
      columns: { data: true, revision: true },
    }) ?? { revision: 0, data: '' }
  },

  async write(key: RecordKey, { data, revision }: LearningRecord) {
    const next = { data, revision: revision + 1 }
    const result = revision === 0
      ? await db.insert(learningRecords).values({ ...key, ...next }).onConflictDoNothing().returning({ revision: learningRecords.revision })
      : await db.update(learningRecords).set(next).where(and(recordFilter(key), eq(learningRecords.revision, revision))).returning({ revision: learningRecords.revision })

    return result.length ? { saved: true, ...next } : { saved: false, ...await this.read(key) }
  },

  async languages(userId: number, target: string) {
    const rows = await db.selectDistinct({ language: userDictionary.language }).from(userDictionary).where(and(eq(userDictionary.userId, userId), eq(userDictionary.targetLanguage, target)))

    return rows.map(row => row.language)
  },

  quotes(userId: number, language: string) {
    return db.select({
      id: highlights.id,
      bookId: highlights.bookId,
      pageNum: highlights.pageNum,
      text: highlights.text,
      translation: highlights.translation,
    }).from(highlights).innerJoin(books, eq(highlights.bookId, books.id)).where(and(eq(highlights.userId, userId), eq(books.language, language), or(eq(books.userId, userId), eq(books.isPublic, true)))).orderBy(desc(highlights.createdAt), desc(highlights.id)).limit(12)
  },

  cards(userId: number, language: string, target: string) {
    return db.query.userDictionary.findMany({
      columns: {
        word: true,
        id: true,
        state: true,
        stability: true,
        reps: true,
        lapses: true,
        translation: true,
      },
      where: and(eq(userDictionary.userId, userId), eq(userDictionary.language, language), eq(userDictionary.targetLanguage, target)),
    })
  },
}
