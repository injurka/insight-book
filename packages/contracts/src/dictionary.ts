import { z } from 'zod'

export const ImportCsvRequestSchema = z.object({
  rows: z.array(z.record(z.string(), z.string())).min(1).max(2000),
  mapping: z.object({
    word: z.string().min(1),
    translation: z.string().optional(),
    transcription: z.string().optional(),
    tags: z.string().optional(),
  }),
  language: z.string().trim().min(1).max(32),
  deckId: z.number().int().positive().optional(),
  newDeckName: z.string().trim().max(200).optional(),
  autoFill: z.boolean().optional(),
}).refine(data => data.rows.some(row => row[data.mapping.word]?.trim()), { message: 'No words to import' })

export type ImportCsvRequest = z.infer<typeof ImportCsvRequestSchema>

export const WordEncounterSchema = z.object({
  id: z.number(),
  wordId: z.number(),
  bookId: z.number().nullable().default(null),
  sentence: z.string().default(''),
  createdAt: z.string(),
  bookTitle: z.string().optional(),
  book: z.object({ title: z.string().default('') }).nullable().optional(),
})

export const UserDictItemSchema = z.object({
  id: z.number(),
  deckIds: z.array(z.number()).default([]),
  word: z.string().default(''),
  transcription: z.string().nullable().default(null),
  translation: z.string().nullable().default(null),
  language: z.string().default('en'),
  targetLanguage: z.string().default('ru'),
  notes: z.string().nullable().default(null),
  tags: z.string().nullable().default(null),
  difficulty: z.string().nullable().default(null),
  grammarNote: z.string().nullable().default(null),
  vocabularyNote: z.string().nullable().default(null),

  // FSRS Fields
  state: z.number().default(0),
  due: z.string(),
  stability: z.number().default(0),
  difficultyFsrs: z.number().default(0),
  scheduledDays: z.number().default(0),
  reps: z.number().default(0),
  lapses: z.number().default(0),
  lastReview: z.string().nullable().default(null),
  learningSteps: z.number().default(0),

  createdAt: z.string(),
  updatedAt: z.string(),

  encounters: z.array(WordEncounterSchema).optional(),
})

export const DictDeckSchema = z.object({
  id: z.number(),
  userId: z.number(),
  name: z.string().default(''),
  language: z.string().default('en'),
  targetLanguage: z.string().default('ru'),
  createdAt: z.string(),
})

export const CatalogDeckSchema = z.object({
  id: z.number(),
  name: z.string().default(''),
  language: z.string().default('en'),
  targetLanguage: z.string().default('ru'),
  wordCount: z.number().default(0),
  description: z.string().optional(),
  author: z.string().optional(),
  difficulty: z.string().optional(),
})

export const CatalogWordSchema = z.object({
  id: z.number(),
  word: z.string().default(''),
  translation: z.string().optional(),
  transcription: z.string().optional(),
})

export const PromptItemSchema = z.object({
  id: z.number(),
  name: z.string().default(''),
  prompt: z.string().default(''),
  userId: z.number().optional(),
})

export const DictionaryPageSchema = z.object({
  items: z.array(UserDictItemSchema),
  total: z.number(),
  totalWords: z.number(),
  nextOffset: z.number().nullable(),
  languages: z.array(z.string()),
  deckCounts: z.array(z.object({ deckId: z.number(), count: z.number() })),
})

/** ── Dictionary Request DTOs ───────────────────────────────────────────────── */
export const UpsertUserDictRequestSchema = z.object({
  word: z.string().min(1, 'Слово обязательно'),
  transcription: z.string().nullable().optional(),
  translation: z.string().nullable().optional(),
  language: z.string().min(1, 'Язык обязателен'),
  notes: z.string().nullable().optional(),
  tags: z.string().nullable().optional(),
  difficulty: z.string().nullable().optional(),
  grammarNote: z.string().nullable().optional(),
  vocabularyNote: z.string().nullable().optional(),
  deckIds: z.array(z.number()).optional(),
  contextSentence: z.string().optional(),
  contextBookId: z.number().optional(),
  contextOnly: z.boolean().optional(),
}).refine(item => !item.contextOnly || !!item.contextSentence?.trim(), {
  path: ['contextSentence'],
  message: 'Контекст обязателен для записи в журнале встреч',
})

export const SrsReviewRequestSchema = z.object({
  wordId: z.number(),
  grade: z.number().int().min(1).max(4),
  reviewedAt: z.iso.datetime().optional(),
})

export const CreateDeckRequestSchema = z.object({
  name: z.string().min(1, 'Название обязательно'),
  language: z.string().optional(),
})

const filteredWordsSchema = z.object({
  filter: z.object({
    targetLang: z.string().min(1).max(32),
    language: z.string().max(20),
    search: z.string().max(500),
    decks: z.string().max(2000),
    difficulties: z.string().max(500),
    statuses: z.string().max(100),
  }).strict(),
  excludedIds: z.array(z.number().int().positive()),
})

export type FilteredWords = z.infer<typeof filteredWordsSchema>
export type WordSelection = number[] | FilteredWords

export const BulkWordActionRequestSchema = z.object({
  wordIds: z.array(z.number().int().positive()),
  deckIds: z.array(z.number().int().positive()).optional(),
  selection: filteredWordsSchema.optional(),
}).refine(data => !data.selection || !data.wordIds.length)

export interface DictionaryPageOptions {
  beforeId?: number
  beforeUpdatedAt?: string
  offset?: number
  limit?: number
  search?: string
  language?: string
  decks?: string
  difficulties?: string
  statuses?: string
}

export type WordEncounterDomain = z.infer<typeof WordEncounterSchema>
export type UserDictItemDomain = z.infer<typeof UserDictItemSchema>
export type DictDeckDomain = z.infer<typeof DictDeckSchema>
export type CatalogDeckDomain = z.infer<typeof CatalogDeckSchema>
export type CatalogWordDomain = z.infer<typeof CatalogWordSchema>
export type PromptItemDomain = z.infer<typeof PromptItemSchema>
export type DictionaryPage = z.infer<typeof DictionaryPageSchema>
export type UpsertUserDictDto = z.infer<typeof UpsertUserDictRequestSchema>
export type SrsReviewDto = z.infer<typeof SrsReviewRequestSchema>
export type CreateDeckDto = z.infer<typeof CreateDeckRequestSchema>
export type BulkWordActionDto = z.infer<typeof BulkWordActionRequestSchema>
