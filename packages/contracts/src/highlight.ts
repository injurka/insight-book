import { z } from 'zod'
import { LlmAnalysisSchema } from './analysis'

export const HighlightSchema = z.object({
  id: z.number(),
  userId: z.number(),
  bookId: z.number(),
  text: z.string().default(''),
  translation: z.string().nullable().default(null),
  note: z.string().nullable().default(null),
  color: z.string().default('yellow'),
  chapter: z.string().nullable().default(null),
  mangaAnchor: z.string().nullish(),
  pageNum: z.coerce.number().default(0),
  analysisData: LlmAnalysisSchema.nullish(),
  createdAt: z.string(),
})

export const CreateHighlightRequestSchema = z.object({
  bookId: z.coerce.number({ message: 'bookId обязателен' }),
  text: z.string().min(1, 'Текст выделения не может быть пустым'),
  translation: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
  chapter: z.string().nullable().optional(),
  mangaAnchor: z.string().max(160).nullish(),
  pageNum: z.coerce.number().int().min(1, 'Номер страницы должен быть больше 0'),
  analysisData: LlmAnalysisSchema.nullable().optional(),
})

export const UpdateHighlightRequestSchema = z.object({
  text: z.string().min(1).optional(),
  translation: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
  chapter: z.string().nullable().optional(),
  pageNum: z.coerce.number().int().min(1).optional(),
  analysisData: LlmAnalysisSchema.nullable().optional(),
})

export type HighlightDomain = z.infer<typeof HighlightSchema>
export type CreateHighlightDto = z.infer<typeof CreateHighlightRequestSchema>
export type UpdateHighlightDto = z.infer<typeof UpdateHighlightRequestSchema>
