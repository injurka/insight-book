import { z } from 'zod'
import { createPaginatedResponseSchema } from './admin'
import { LlmAnalysisSchema } from './analysis'

export const WordAnalysisVoteSchema = z.enum(['up', 'down'])
export const WordAnalysisFeedbackStateSchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false) }),
  z.object({ available: z.literal(true), vote: WordAnalysisVoteSchema.nullable() }),
])

const WordAnalysisTargetSchema = z.object({
  word: z.string(),
  language: z.string(),
  targetLanguage: z.string(),
  revision: z.string(),
})

export const WordAnalysisFeedbackQueueSchema = createPaginatedResponseSchema(WordAnalysisTargetSchema.extend({
  cacheKey: z.string(),
  upvotes: z.number(),
  downvotes: z.number(),
  lastDownvoteAt: z.string(),
  current: z.boolean(),
}))

export type WordAnalysisVote = z.infer<typeof WordAnalysisVoteSchema>
export type WordAnalysisFeedbackState = z.infer<typeof WordAnalysisFeedbackStateSchema>
export type WordAnalysisFeedbackTarget = z.infer<typeof WordAnalysisTargetSchema>
export type WordAnalysisFeedbackQueue = z.infer<typeof WordAnalysisFeedbackQueueSchema>

export function serializeWordAnalysis(analysis: unknown): string {
  return JSON.stringify(LlmAnalysisSchema.parse(analysis))
}
