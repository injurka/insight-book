import type { WordAnalysisFeedbackQuery, WordAnalysisFeedbackQueue, WordAnalysisFeedbackReason, WordAnalysisFeedbackState, WordAnalysisFeedbackTarget, WordAnalysisVote } from '@injurka/insight-book-contracts'
import { and, desc, eq, ne, sql } from 'drizzle-orm'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import { llmCache, wordAnalysisFeedback, wordAnalysisFeedbackVersions } from '../db/schema'
import { AppError } from '../utils/errors'
import { hashSentence, isValidWordForLanguage, normalizeLanguageCode } from '../utils/helpers'
import { readWordAnalysisRevision } from '../utils/word-analysis-revision'

const versions = wordAnalysisFeedbackVersions
const feedback = wordAnalysisFeedback

function voteState(vote: WordAnalysisVote | null, reason?: WordAnalysisFeedbackReason | null): WordAnalysisFeedbackState {
  return { available: true, vote, ...(reason ? { reason } : {}) }
}

function countReason(reason: WordAnalysisFeedbackReason) {
  const count = sql<number>`count(case when ${feedback.reason} = ${reason} then 1 end)`

  return count.as(reason)
}

export class WordAnalysisFeedbackService {
  constructor(private readonly database = db) {}

  private resolveTarget(userId: number, target: WordAnalysisFeedbackTarget) {
    const language = normalizeLanguageCode(target.language)

    if (!isValidWordForLanguage(target.word, language, { allowLatinFallback: true }))
      throw new AppError(400, ERROR_CODES.ANALYSIS.INVALID_WORD, 'Invalid word for this language')

    const cacheKey = hashSentence(target.word, language, target.targetLanguage)
    const revision = target.revision
    const versionWhere = and(eq(versions.cacheKey, cacheKey), eq(versions.revision, revision))
    const voteWhere = and(eq(feedback.cacheKey, cacheKey), eq(feedback.revision, revision), eq(feedback.userId, userId))

    return { cacheKey, revision, versionWhere, voteWhere }
  }

  async getVote(userId: number, target: WordAnalysisFeedbackTarget): Promise<WordAnalysisFeedbackState> {
    const { cacheKey, revision, versionWhere, voteWhere } = this.resolveTarget(userId, target)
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
      columns: { vote: true, reason: true },
      where: voteWhere,
    })

    return voteState(vote?.vote ?? null, vote?.reason)
  }

  async setVote(userId: number, target: WordAnalysisFeedbackTarget, vote: WordAnalysisVote | null): Promise<WordAnalysisFeedbackState> {
    const { cacheKey, revision, versionWhere, voteWhere } = this.resolveTarget(userId, target)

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
          set: { vote, reason: null, updatedAt },
          setWhere: ne(feedback.vote, vote),
        })

        const row = await tx.query.wordAnalysisFeedback.findFirst({
          columns: { reason: true },
          where: voteWhere,
        })

        return voteState(vote, row?.reason)
      }

      await tx.delete(feedback).where(voteWhere)

      return voteState(null)
    })
  }

  async setReason(userId: number, target: WordAnalysisFeedbackTarget, reason: WordAnalysisFeedbackReason | null): Promise<WordAnalysisFeedbackState> {
    const { voteWhere } = this.resolveTarget(userId, target)
    const [updated] = await this.database.update(feedback)
      .set({ reason })
      .where(and(voteWhere, eq(feedback.vote, 'down')))
      .returning({ reason: feedback.reason })

    return updated ? voteState('down', updated.reason) : this.getVote(userId, target)
  }

  async list({
    page = 1,
    limit = 25,
    filter = 'reported',
    scope,
    sort,
    search,
  }: WordAnalysisFeedbackQuery = {}): Promise<WordAnalysisFeedbackQueue> {
    const ratings = this.database.select({
      cacheKey: feedback.cacheKey,
      revision: feedback.revision,
      upvotes: sql<number>`count(case when ${feedback.vote} = 'up' then 1 end)`.as('upvotes'),
      downvotes: sql<number>`count(case when ${feedback.vote} = 'down' then 1 end)`.as('downvotes'),
      meaning: countReason('meaning'),
      pronunciation: countReason('pronunciation'),
      explanation: countReason('explanation'),
      lastDownvoteAt: sql<string | null>`max(case when ${feedback.vote} = 'down' then ${feedback.updatedAt} end)`.as('last_downvote_at'),
      lastVoteAt: sql<string>`max(${feedback.updatedAt})`.as('last_vote_at'),
    }).from(feedback).groupBy(feedback.cacheKey, feedback.revision).as('ratings')

    const versionJoin = and(eq(versions.cacheKey, ratings.cacheKey), eq(versions.revision, ratings.revision))
    const recent = filter === 'reported' ? ratings.lastDownvoteAt : ratings.lastVoteAt
    const order = [desc(recent), ratings.cacheKey, ratings.revision]

    if (sort === 'upvotes' || sort === 'downvotes')
      order.unshift(desc(ratings[sort]))

    const rows = await this.database.select({
      cacheKey: ratings.cacheKey,
      revision: ratings.revision,
      upvotes: ratings.upvotes,
      downvotes: ratings.downvotes,
      reasons: {
        meaning: ratings.meaning,
        pronunciation: ratings.pronunciation,
        explanation: ratings.explanation,
      },
      lastDownvoteAt: ratings.lastDownvoteAt,
      lastVoteAt: ratings.lastVoteAt,
      word: versions.word,
      language: versions.language,
      targetLanguage: versions.targetLanguage,
      currentAnalysis: llmCache.analysis,
    }).from(ratings).innerJoin(versions, versionJoin).leftJoin(llmCache, eq(llmCache.sentenceHash, ratings.cacheKey)).orderBy(...order)

    const currentRevisions = new Map<string, string | undefined>()
    const scoped = rows.map(({ currentAnalysis, ...row }) => {
      if (!currentRevisions.has(row.cacheKey))
        currentRevisions.set(row.cacheKey, readWordAnalysisRevision(currentAnalysis)?.revision)

      return { ...row, current: currentRevisions.get(row.cacheKey) === row.revision }
    }).filter(row => !scope || row.current === (scope === 'current'))

    const overview = {
      revisions: scoped.length,
      upvotes: 0,
      downvotes: 0,
      reasons: { meaning: 0, pronunciation: 0, explanation: 0 },
    }
    const term = search?.trim().toLowerCase()
    const matches = scoped.filter((row) => {
      overview.upvotes += row.upvotes
      overview.downvotes += row.downvotes
      overview.reasons.meaning += row.reasons.meaning
      overview.reasons.pronunciation += row.reasons.pronunciation
      overview.reasons.explanation += row.reasons.explanation

      if (term && !row.word.toLowerCase().includes(term))
        return false

      if (filter === 'reported')
        return row.downvotes > 0

      return filter !== 'positive' || row.downvotes === 0
    })
    const offset = (page - 1) * limit

    return {
      data: matches.slice(offset, offset + limit),
      total: matches.length,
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
