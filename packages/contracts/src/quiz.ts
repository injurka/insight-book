import { z } from 'zod'

export const QuizLevelSchema = z.object({
  id: z.number(),
  language: z.string().default('en'),
  levelValue: z.string().default(''),
  bestScore: z.number().default(0),
  stars: z.number().default(0),
  unlocked: z.boolean().catch(false),
})

export const QuizQuestionSchema = z.object({
  type: z.enum(['choice', 'cloze', 'reorder']).catch('choice'),
  question: z.string().default(''),
  options: z.array(z.string()).default([]),
  correctAnswer: z.string().default(''),
  explanation: z.string().default(''),
})

export const QuizQuestionsResponseSchema = z.object({
  questions: z.array(QuizQuestionSchema).default([]),
  cached: z.boolean().catch(false),
})

export const QuizGenerateRequestSchema = z.object({
  language: z.string().min(1).max(32),
  levelValue: z.string().min(1).max(64),
})

export const QuizSubmitRequestSchema = z.object({
  language: z.string().min(1).max(32),
  levelValue: z.string().min(1).max(64),
  score: z.number().min(0).max(100),
})

export const QuizSubmitResponseSchema = z.object({
  success: z.boolean(),
  score: z.number(),
  starsEarned: z.number(),
  isPassed: z.boolean(),
  nextLevelUnlocked: z.boolean(),
  nextLevelValue: z.string().nullable(),
})

export type QuizLevelDomain = z.infer<typeof QuizLevelSchema>
export type QuizQuestionDomain = z.infer<typeof QuizQuestionSchema>
export type QuizQuestionsResponseDomain = z.infer<typeof QuizQuestionsResponseSchema>
export type QuizGenerateRequestDto = z.infer<typeof QuizGenerateRequestSchema>
export type QuizSubmitRequestDto = z.infer<typeof QuizSubmitRequestSchema>
export type QuizSubmitResponseDomain = z.infer<typeof QuizSubmitResponseSchema>
