import { z } from 'zod'

/** Built-in billing actions. Third-party plugins can also supply custom keys. */
export const tokenActions = [
  'analyze_sentence',
  'regenerate_word_analysis',
  'chinese_sentence_deep_analyze',
  'russian_sentence_deep_analyze',
  'dialogue_trainer_chat',
  'dialogue_stt_transcribe',
  'detective_case_generate',
  'detective_answer_grade',
  'grammar_generate',
  'generate_grammar_test',
  'explain_grammar_rule',
  'llm_generate',
  'analyze_batch',
  'analyze_book',
  'analyze_manga',
  'book_metadata',
  'dict_examples',
  'dict_autofill',
  'tts_generation',
  'ocr_layout',
  'ocr_refine',
  'deep_dive_collocations',
  'deep_dive_radicals',
  'check_pronunciation_stt',
  'check_pronunciation_llm',
  'chat_ai',
  'generate_quiz',
  'push_word',
  'push_general',
] as const
export type TokenAction = typeof tokenActions[number]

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
