import { z } from 'zod'
import { createPaginatedResponseSchema } from './admin'
import { LlmAnalysisSchema } from './analysis'

export const WordAnalysisVoteSchema = z.enum(['up', 'down'])
export const WordAnalysisFeedbackReasonSchema = z.enum(['meaning', 'pronunciation', 'explanation'])
export const WordAnalysisFeedbackFilterSchema = z.enum(['all', 'reported', 'positive'])
export const WordAnalysisFeedbackScopeSchema = z.enum(['current', 'history'])
export const WordAnalysisFeedbackSortSchema = z.enum(['recent', 'downvotes', 'upvotes'])
export const WordAnalysisFeedbackStateSchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false) }),
  z.object({
    available: z.literal(true),
    vote: WordAnalysisVoteSchema.nullable(),
    reason: WordAnalysisFeedbackReasonSchema.optional(),
  }),
])

const ReasonCountsSchema = z.record(WordAnalysisFeedbackReasonSchema, z.number())

const WordAnalysisTargetSchema = z.object({
  word: z.string(),
  language: z.string(),
  targetLanguage: z.string(),
  revision: z.string(),
})

const WordAnalysisFeedbackOverviewSchema = z.object({
  revisions: z.number(),
  upvotes: z.number(),
  downvotes: z.number(),
  reasons: ReasonCountsSchema,
})

export const WordAnalysisFeedbackQueueSchema = createPaginatedResponseSchema(WordAnalysisTargetSchema.extend({
  cacheKey: z.string(),
  upvotes: z.number(),
  downvotes: z.number(),
  reasons: ReasonCountsSchema,
  lastDownvoteAt: z.string().nullable(),
  lastVoteAt: z.string(),
  current: z.boolean(),
})).extend({
  overview: WordAnalysisFeedbackOverviewSchema,
})

export type WordAnalysisVote = z.infer<typeof WordAnalysisVoteSchema>
export type WordAnalysisFeedbackReason = z.infer<typeof WordAnalysisFeedbackReasonSchema>
export type WordAnalysisFeedbackState = z.infer<typeof WordAnalysisFeedbackStateSchema>
export type WordAnalysisFeedbackTarget = z.infer<typeof WordAnalysisTargetSchema>
export type WordAnalysisFeedbackQueue = z.infer<typeof WordAnalysisFeedbackQueueSchema>
export interface WordAnalysisFeedbackQuery {
  scope?: z.infer<typeof WordAnalysisFeedbackScopeSchema>
  page?: number
  limit?: number
  filter?: z.infer<typeof WordAnalysisFeedbackFilterSchema>
  sort?: z.infer<typeof WordAnalysisFeedbackSortSchema>
  search?: string
}

export function serializeWordAnalysis(analysis: unknown): string {
  return JSON.stringify(LlmAnalysisSchema.parse(analysis))
}
