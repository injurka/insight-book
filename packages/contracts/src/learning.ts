import { z } from 'zod'
import { UserDictItemSchema } from './dictionary'

export const LearningFeedSchema = z.object({
  languages: z.array(z.string()),
  due: z.number(),
  cards: z.array(UserDictItemSchema),
  quotes: z.array(z.object({
    id: z.number(),
    bookId: z.number(),
    text: z.string(),
    pageNum: z.number(),
    translation: z.string().nullable(),
  })),
})

export const ReadingProfileSchema = z.object({
  language: z.string(),
  totalPages: z.number(),
  covered: z.array(z.number()),
  words: z.array(z.object({
    word: z.string(),
    name: z.boolean(),
    forms: z.array(z.string()).optional(),
    functional: z.boolean().optional(),
    // Sparse occurrences preserve page numbers even when manga OCR is incomplete.
    pages: z.array(z.tuple([z.number(), z.number()])),
    card: UserDictItemSchema.pick({
      id: true,
      translation: true,
      word: true,
      state: true,
      reps: true,
      stability: true,
      lapses: true,
    }).optional(),
  })),
})

export const LearningRecordSchema = z.object({
  revision: z.number().int().nonnegative(),
  data: z.string().max(512_000),
})

export type LearningRecord = z.infer<typeof LearningRecordSchema>
export type LearningFeed = z.infer<typeof LearningFeedSchema>
export type ReadingProfile = z.infer<typeof ReadingProfileSchema>
