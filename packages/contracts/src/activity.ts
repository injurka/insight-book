import { z } from 'zod'

export const ActivityStatsSchema = z.object({
  heatmap: z.array(z.object({
    date: z.string(),
    count: z.number().default(0),
  })).default([]),
  learnedWords: z.number().default(0),
  readPages: z.number().default(0),
  difficulties: z.array(z.object({
    language: z.string().default('en'),
    difficulty: z.string().default(''),
    count: z.number().default(0),
  })).default([]),
  quizProgress: z.array(z.object({
    language: z.string().default('en'),
    levelValue: z.string().default(''),
    bestScore: z.number().default(0),
    stars: z.number().default(0),
    unlocked: z.boolean().catch(false),
  })).optional(),
})

export const ActivityTokensSchema = z.object({
  stats: z.array(z.object({
    action: z.string().default(''),
    inputTokens: z.number().default(0),
    outputTokens: z.number().default(0),
    cost: z.number().default(0),
  })).default([]),
  daily: z.array(z.object({
    date: z.string(),
    inputTokens: z.number().default(0),
    outputTokens: z.number().default(0),
    cost: z.number().optional(),
  })).default([]),
  totalCost: z.number().default(0),
})

export const ActivitySectionSchema = z.enum(['reader', 'srs', 'library', 'other'])

export const QueuedProductEventSchema = z.object({
  event: z.string().min(1),
  meta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullable().optional(),
  timestamp: z.string(),
})

export type ActivitySection = z.infer<typeof ActivitySectionSchema>
export type ActivityStatsDomain = z.infer<typeof ActivityStatsSchema>
export type ActivityTokensDomain = z.infer<typeof ActivityTokensSchema>
export type QueuedProductEvent = z.infer<typeof QueuedProductEventSchema>
