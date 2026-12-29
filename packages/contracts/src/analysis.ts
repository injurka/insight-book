import { z } from 'zod'

export const GrammarRuleSchema = z.preprocess((val: unknown) => {
  if (typeof val === 'string') {
    return {
      pattern: val,
      explanation: '',
      example: '',
    }
  }

  return val
}, z.object({
  pattern: z.string().catch('').default(''),
  explanation: z.string().catch('').default(''),
  example: z.string().catch('').default(''),
}))

export const VocabItemSchema = z.preprocess((val: unknown) => {
  if (typeof val === 'string') {
    return {
      word: val,
      transcription: '',
      meaning: '',
      usageInContext: '',
    }
  }

  // Backward compatibility with legacy LLM keys (pinyin -> transcription, translation -> meaning)
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>

    return {
      word: obj.word ?? '',
      transcription: obj.transcription ?? obj.pinyin ?? '',
      meaning: obj.meaning ?? obj.translation ?? '',
      usageInContext: obj.usageInContext ?? '',
    }
  }

  return val
}, z.object({
  word: z.string().catch('').default(''),
  transcription: z.string().catch('').default(''),
  meaning: z.string().catch('').default(''),
  usageInContext: z.string().catch('').default(''),
}))

export const LlmAnalysisSchema = z.object({
  transcription: z.string().catch('').default(''),
  translation: z.string().catch('').default(''),
  grammarRules: z.array(GrammarRuleSchema).catch([]).default([]),
  vocabulary: z.array(VocabItemSchema).catch([]).default([]),
})

export const WordAutoFillResponseSchema = z.object({
  transcription: z.string().default(''),
  translation: z.string().default(''),
  difficulty: z.string().default(''),
  tags: z.string().default(''),
  grammarNote: z.string().default(''),
  vocabularyNote: z.string().default(''),
})

export const WordExampleSchema = z.object({
  type: z.string().default(''),
  original: z.string().default(''),
  transcription: z.string().default(''),
  translation: z.string().default(''),
  literal_translation: z.string().default(''),
})

export const WordCollocationSchema = z.object({
  original: z.string().default(''),
  transcription: z.string().default(''),
  translation: z.string().default(''),
})

export const WordRelationItemSchema = z.object({
  word: z.string().default(''),
  transcription: z.string().default(''),
  translation: z.string().default(''),
})

export const WordRelationsSchema = z.object({
  synonyms: z.array(WordRelationItemSchema).optional(),
  antonyms: z.array(WordRelationItemSchema).optional(),
})

export const GeneratedWordExamplesSchema = z.object({
  word: z.string().default(''),
  transcription: z.string().default(''),
  main_translations: z.array(z.string()).default([]),
  vocabulary: z.array(VocabItemSchema).optional(),
  mnemonics: z.string().optional(),
  grammar_note: z.string().optional(),
  examples: z.array(WordExampleSchema).optional(),
  collocations: z.array(WordCollocationSchema).optional(),
  relations: WordRelationsSchema.optional(),
})

export const BookAnalysisResponseSchema = z.object({
  description: z.string().default(''),
  difficulty: z.string().default(''),
  tags: z.array(z.string()).default([]),
})

export const BatchAnalysisResultItemSchema = z.object({
  id: z.string(),
  analysis: LlmAnalysisSchema,
})

export const BatchAnalysisResponseSchema = z.array(BatchAnalysisResultItemSchema)

/** ── Analysis Request DTOs ─────────────────────────────────────────────────── */
export const AnalyzeSentenceRequestSchema = z.object({
  sentence: z.string()
    .min(1, 'Предложение не может быть пустым')
    .max(600, 'Фраза слишком длинная для детального анализа (макс. 600 символов)'),
  language: z.string().min(1, 'Язык обязателен').max(32),
  context: z.string().max(5000, 'Контекст слишком большой').optional(),
  targetLanguage: z.string().max(32).optional(),
  type: z.enum(['sentence', 'word']).default('sentence'),
  refresh: z.boolean().optional(),
})

export const AnalyzeBatchRequestSchema = z.object({
  items: z.array(z.object({
    id: z.string().max(128),
    sentence: z.string().min(1).max(600, 'Фраза слишком длинная (макс. 600 символов)'),
    context: z.string().max(2000, 'Контекст слишком большой').optional(),
    type: z.enum(['sentence', 'word']).optional(),
  })).max(20, 'Слишком большой пакет'),
  language: z.string().min(1).max(32),
  targetLanguage: z.string().max(32).optional(),
})

export const ANALYSIS_CACHE_VERSION = 1

export const CheckCacheRequestSchema = z.object({
  version: z.literal(ANALYSIS_CACHE_VERSION).optional(),
  items: z.array(z.object({
    text: z.string().max(600),
    type: z.enum(['sentence', 'word']),
  })).max(200, 'Слишком большой пакет'),
  language: z.string().min(1).max(32),
  targetLanguage: z.string().max(32).optional(),
})

export const GenerateExamplesRequestSchema = z.object({
  word: z.string().min(1, 'Слово обязательно').max(100),
  language: z.string().min(1, 'Язык обязателен').max(32),
})

export const DeepDiveRequestSchema = z.object({
  word: z.string().min(1).max(100),
  language: z.string().min(1).max(32),
  mode: z.enum(['collocations', 'radicals']),
})

export type GrammarRuleDomain = z.infer<typeof GrammarRuleSchema>
export type VocabItemDomain = z.infer<typeof VocabItemSchema>
export type LlmAnalysisDomain = z.infer<typeof LlmAnalysisSchema>
export type WordAutoFillResponseDomain = z.infer<typeof WordAutoFillResponseSchema>
export type GeneratedWordExamplesDomain = z.infer<typeof GeneratedWordExamplesSchema>
export type BookAnalysisResponseDomain = z.infer<typeof BookAnalysisResponseSchema>
export type BatchAnalysisResponseDomain = z.infer<typeof BatchAnalysisResponseSchema>
