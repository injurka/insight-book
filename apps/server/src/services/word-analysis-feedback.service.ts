import type { WordAnalysisFeedbackQuery, WordAnalysisFeedbackQueue, WordAnalysisFeedbackState, WordAnalysisFeedbackTarget, WordAnalysisVote } from '@injurka/insight-book-contracts'
import { and, count, desc, eq, gt, ne, sql } from 'drizzle-orm'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import { llmCache, wordAnalysisFeedback, wordAnalysisFeedbackVersions } from '../db/schema'
import { AppError } from '../utils/errors'
import { hashSentence, isValidWordForLanguage, normalizeLanguageCode } from '../utils/helpers'
import { readWordAnalysisRevision } from '../utils/word-analysis-revision'

const versions = wordAnalysisFeedbackVersions
const feedback = wordAnalysisFeedback

export class WordAnalysisFeedbackService {
  constructor(private readonly database = db) {}

  private resolveTarget(target: WordAnalysisFeedbackTarget) {
    const language = normalizeLanguageCode(target.language)

    if (!isValidWordForLanguage(target.word, language, { allowLatinFallback: true }))
      throw new AppError(400, ERROR_CODES.ANALYSIS.INVALID_WORD, 'Invalid word for this language')

    const cacheKey = hashSentence(target.word, language, target.targetLanguage)
    const revision = target.revision
    const versionWhere = and(eq(versions.cacheKey, cacheKey), eq(versions.revision, revision))

    return { cacheKey, revision, versionWhere }
  }

  async getVote(userId: number, target: WordAnalysisFeedbackTarget): Promise<WordAnalysisFeedbackState> {
    const { cacheKey, revision, versionWhere } = this.resolveTarget(target)
    const saved = await this.database.query.wordAnalysisFeedbackVersions.findFirst({
      columns: { cacheKey: true },
      where: versionWhere,
    })

    if (!saved) {
      const current = await this.database.query.llmCache.findFirst({ where: eq(llmCache.sentenceHash, cacheKey) })

      if (readWordAnalysisRevision(current?.analysis)?.revision !== revision)
        return { available: false }
    }

    const vote = await this.database.query.wordAnalysisFeedback.findFirst({
      columns: { vote: true },
      where: and(eq(feedback.cacheKey, cacheKey), eq(feedback.revision, revision), eq(feedback.userId, userId)),
    })

    return { available: true, vote: vote?.vote ?? null }
  }

  async setVote(userId: number, target: WordAnalysisFeedbackTarget, vote: WordAnalysisVote | null): Promise<WordAnalysisFeedbackState> {
    const { cacheKey, revision, versionWhere } = this.resolveTarget(target)

    return this.database.transaction(async (tx) => {
      const saved = await tx.query.wordAnalysisFeedbackVersions.findFirst({
        columns: { cacheKey: true },
        where: versionWhere,
      })

      if (!saved) {
        const current = await tx.query.llmCache.findFirst({ where: eq(llmCache.sentenceHash, cacheKey) })

        if (!current || readWordAnalysisRevision(current.analysis)?.revision !== revision)
          return { available: false }

        if (vote) {
          await tx.insert(versions).values({
            cacheKey,
            revision,
            word: current.sentence,
            language: current.language,
            targetLanguage: current.targetLanguage,
            analysis: current.analysis,
          }).onConflictDoNothing()
        }
      }

      if (vote) {
        const updatedAt = new Date().toISOString()

        await tx.insert(feedback).values({
          cacheKey,
          revision,
          userId,
          vote,
          updatedAt,
        }).onConflictDoUpdate({
          target: [feedback.cacheKey, feedback.revision, feedback.userId],
          set: { vote, updatedAt },
          setWhere: ne(feedback.vote, vote),
        })
      }
      else {
        await tx.delete(feedback).where(and(eq(feedback.cacheKey, cacheKey), eq(feedback.revision, revision), eq(feedback.userId, userId)))
      }

      return { available: true, vote }
    })
  }

  async list({
    page = 1,
    limit = 25,
    filter = 'reported',
    sort,
    search,
  }: WordAnalysisFeedbackQuery = {}): Promise<WordAnalysisFeedbackQueue> {
    const ratings = this.database.select({
      cacheKey: feedback.cacheKey,
      revision: feedback.revision,
      upvotes: sql<number>`count(case when ${feedback.vote} = 'up' then 1 end)`.as('upvotes'),
      downvotes: sql<number>`count(case when ${feedback.vote} = 'down' then 1 end)`.as('downvotes'),
      lastDownvoteAt: sql<string | null>`max(case when ${feedback.vote} = 'down' then ${feedback.updatedAt} end)`.as('last_downvote_at'),
      lastVoteAt: sql<string>`max(${feedback.updatedAt})`.as('last_vote_at'),
    }).from(feedback).groupBy(feedback.cacheKey, feedback.revision).as('ratings')

    const term = search?.trim()
    const matches = and(filter === 'reported' ? gt(ratings.downvotes, 0) : undefined, filter === 'positive' ? eq(ratings.downvotes, 0) : undefined, term ? sql`instr(lower(${versions.word}), lower(${term})) > 0` : undefined)
    const versionJoin = and(eq(versions.cacheKey, ratings.cacheKey), eq(versions.revision, ratings.revision))
    const recent = filter === 'reported' ? ratings.lastDownvoteAt : ratings.lastVoteAt
    const order = [desc(recent), ratings.cacheKey, ratings.revision]

    if (sort === 'upvotes' || sort === 'downvotes')
      order.unshift(desc(ratings[sort]))

    const [rows, [totals], [overview]] = await Promise.all([
      this.database.select({
        cacheKey: ratings.cacheKey,
        revision: ratings.revision,
        upvotes: ratings.upvotes,
        downvotes: ratings.downvotes,
        lastDownvoteAt: ratings.lastDownvoteAt,
        lastVoteAt: ratings.lastVoteAt,
        word: versions.word,
        language: versions.language,
        targetLanguage: versions.targetLanguage,
        currentAnalysis: llmCache.analysis,
      }).from(ratings).innerJoin(versions, versionJoin).leftJoin(llmCache, eq(llmCache.sentenceHash, ratings.cacheKey)).where(matches).orderBy(...order).limit(limit).offset((page - 1) * limit),
      this.database.select({ total: count() }).from(ratings).innerJoin(versions, versionJoin).where(matches),
      this.database.select({
        revisions: count(),
        upvotes: sql<number>`coalesce(sum(${ratings.upvotes}), 0)`,
        downvotes: sql<number>`coalesce(sum(${ratings.downvotes}), 0)`,
      }).from(ratings),
    ])

    return {
      data: rows.map(({ currentAnalysis, ...row }) => ({
        ...row,
        current: readWordAnalysisRevision(currentAnalysis)?.revision === row.revision,
      })),
      total: totals.total,
      overview,
      page,
      limit,
    }
  }

  async getAnalysis(cacheKey: string, revision: string) {
    const version = await this.database.query.wordAnalysisFeedbackVersions.findFirst({
      columns: { analysis: true },
      where: and(eq(versions.cacheKey, cacheKey), eq(versions.revision, revision)),
    })
    const snapshot = readWordAnalysisRevision(version?.analysis)

    if (!snapshot)
      throw new AppError(404, ERROR_CODES.ANALYSIS.WORD_ANALYSIS_FEEDBACK_NOT_FOUND, 'Word analysis feedback not found')

    return snapshot.analysis
  }
}

export const wordAnalysisFeedbackService = new WordAnalysisFeedbackService()
