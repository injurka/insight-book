import { z } from 'zod'

export const TocItemSchema = z.object({
  imageBytes: z.number().int().nonnegative().optional(),
  id: z.string(),
  href: z.string().default(''),
  title: z.string().default('Unknown'),
  order: z.number().default(0),
  level: z.number().default(1),
  pageNum: z.number().optional(),
})

export const LexicalWordDataSchema = z.object({
  word: z.string(),
  pos: z.string(),
  count: z.number(),
  pageCount: z.number().optional(),
  forms: z.array(z.string()).optional(),
})

export const LexicalDataGroupSchema = z.object({
  nouns: z.array(LexicalWordDataSchema).default([]),
  verbs: z.array(LexicalWordDataSchema).default([]),
  adjs: z.array(LexicalWordDataSchema).default([]),
  properNouns: z.array(LexicalWordDataSchema).default([]),
  rareWords: z.array(LexicalWordDataSchema).default([]),
  version: z.number().optional(),
  phrases: z.array(LexicalWordDataSchema).optional(),
  words: z.array(LexicalWordDataSchema).optional(),
  metrics: z.object({
    tokens: z.number(),
    contentTokens: z.number(),
    vocabulary: z.number(),
    pages: z.number(),
    sampleSize: z.number(),
    diversity: z.number().nullable(),
    rareLimit: z.number(),
    tagged: z.boolean(),
  }).optional(),
})

function parseJsonString(val: unknown): unknown {
  if (typeof val !== 'string')
    return val

  try {
    return JSON.parse(val)
  }
  catch {
    return null
  }
}

export const BookStatsSchema = z.object({
  bookId: z.number(),
  description: z.string().nullable().transform(v => v ?? ''),
  difficulty: z.string().nullable().transform(v => v ?? ''),
  tags: z.preprocess(val => (typeof val === 'string' ? parseJsonString(val) : val), z.array(z.string()).catch([])).default([]),
  totalChars: z.number().nullable().transform(v => v ?? 0),
  uniqueChars: z.number().nullable().transform(v => v ?? 0),
  totalSentences: z.number().nullable().transform(v => v ?? undefined).optional(),
  totalWords: z.number().nullable().transform(v => v ?? undefined).optional(),
  posDistribution: z.preprocess(parseJsonString, z.record(z.string(), z.number()).nullable().catch(null)).optional(),
  topWords: z.preprocess(parseJsonString, z.union([z.array(LexicalWordDataSchema), LexicalDataGroupSchema]).nullable().catch(null)).optional(),
  lexicalDiversity: z.number().nullable().optional(),
})

export const BookSchema = z.object({
  id: z.number(),
  title: z.string().nullable().transform(val => val ?? ''),
  author: z.string().nullable().default(null),
  coverUrl: z.string().nullable().default(null),
  localCoverUrl: z.string().optional(),
  filePath: z.string().default(''),
  language: z.string().default('en'),
  totalPages: z.number().default(1),
  currentPage: z.coerce.number().nullable().default(1),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
  userId: z.number().optional(),
  type: z.string().optional(),
  toc: z.preprocess((val) => {
    if (typeof val === 'string') {
      try {
        return JSON.parse(val)
      }
      catch {
        return []
      }
    }

    return val
  }, z.array(TocItemSchema)).optional(),

  stats: BookStatsSchema.nullish(),
  series: z.string().nullish(),
  seriesNumber: z.number().nullish(),
  collection: z.string().nullish(),
  isPublic: z.boolean().optional(),
  publicStatus: z.enum(['private', 'pending', 'public', 'rejected']).catch('private').optional(),
  textDirection: z.string().nullish(),
  progressUpdatedAt: z.string().nullish(),
  analysesCount: z.number().optional(),
  analyzedPages: z.number().optional(),
  cachedSentences: z.number().optional(),
  cachedWords: z.number().optional(),
  cachedTts: z.number().optional(),

  status: z.string().catch('reading').optional(),
  isFavorite: z.boolean().catch(false).optional(),

  processStatus: z.enum(['processing', 'ready', 'error']).optional(),
  processError: z.string().nullish(),
})

export const PublicBooksResponseSchema = z.object({
  languages: z.array(z.string()).optional(),
  data: z.array(BookSchema).default([]),
  total: z.number().default(0),
  page: z.number().default(1),
  limit: z.number().default(20),
})

export const BookSentenceCoverageSchema = z.object({
  translated: z.int().nonnegative(),
  total: z.int().nonnegative(),
}).refine(value => value.translated <= value.total)

export type BookSentenceCoverage = z.infer<typeof BookSentenceCoverageSchema>

export const PageDictEntrySchema = z.object({
  transcription: z.string().default(''),
  translation: z.string().default(''),
  isUserDict: z.boolean().optional(),
})

export const OcrBlockSchema = z.object({
  id: z.number().default(0),
  text: z.string().default(''),
  html: z.string().optional(),
  x: z.number().default(0),
  y: z.number().default(0),
  w: z.number().default(0),
  h: z.number().default(0),
})

export const EPUB_NLP_VERSION = 1

export const PagePayloadSchema = z.object({
  nlpLanguage: z.string().optional(),
  nlpVersion: z.number().optional(),
  bookId: z.number(),
  pageNum: z.number(),
  totalPages: z.number(),
  content: z.string().default(''),
  pageDictionary: z.record(z.string(), PageDictEntrySchema).optional(),
  type: z.enum(['epub', 'manga']).optional(),
  imageUrl: z.string().optional(),
  localImageUrl: z.string().optional(),
  imageWidth: z.number().nullish().transform(v => v ?? undefined),
  imageHeight: z.number().nullish().transform(v => v ?? undefined),
  ocrVersion: z.string().optional(),
  ocrBlocks: z.array(OcrBlockSchema).optional(),
})

export const PageDictionaryResponseSchema = z.object({
  pageDictionary: z.record(z.string(), PageDictEntrySchema).default({}),
})

/** ── Book Request DTOs (Server Standard Schema + Client) ───────────────────── */
// Imported values can predate today's write constraints. Compare them verbatim.
const SavedBookFields = z.object({
  title: z.string(),
  author: z.string().nullable(),
  language: z.string(),
  createdAt: z.string(),
  series: z.string().nullable(),
  seriesNumber: z.number().nullable(),
  status: z.string(),
  isFavorite: z.boolean(),
  collection: z.string().nullable(),
  textDirection: z.string().nullable(),
}).partial()

export const UpdateBookSchema = SavedBookFields.extend({
  title: z.string().max(500).regex(/\S/).optional(),
  author: z.string().max(500).nullable().optional(),
  language: z.string().max(32).optional(),
  createdAt: z.string().max(64).optional(),
  series: z.string().max(255).nullable().optional(),
  seriesNumber: z.number().int().min(0).nullable().optional(),
  status: z.enum(['reading', 'to-read', 'have-read']).optional(),
  collection: z.string().max(255).nullable().optional(),
  textDirection: z.string().max(32).nullable().optional(),
  currentPage: z.number().int().min(1).optional(),
  publicStatus: z.enum(['private', 'pending']).optional(),
  expected: SavedBookFields.optional(),
})

export function isBookPublished(book: { isPublic?: boolean, publicStatus?: string }) {
  return book.isPublic === true || book.publicStatus === 'public'
}

export const DESCRIPTION_LANGS = ['ru', 'en', 'zh'] as const
const descriptionMap = z.record(z.string(), z.string())
export function bookDescriptions(raw: string | null | undefined) {
  const parsed = descriptionMap.safeParse(parseJsonString(raw))

  return { ru: '', en: '', zh: '', ...(parsed.success ? parsed.data : { ru: raw ?? '' }) }
}

const StatsFields = z.object({
  description: z.string().optional(),
  descriptionByLang: z.partialRecord(z.enum(DESCRIPTION_LANGS), z.string()).optional(),
  difficulty: z.string().optional(),
  tags: z.array(z.string()).optional(),
})
export const UpdateStatsSchema = StatsFields.extend({
  expected: StatsFields.optional(),
}).refine(data => data.description === undefined || data.descriptionByLang === undefined)

export const UpdateStatsResponseSchema = z.object({ success: z.literal(true), stats: BookStatsSchema })

export const CreateCustomBookSchema = z.object({
  title: z.string().min(1, 'Название обязательно').max(500),
  text: z.string().default(''),
  targetLang: z.string().default('ru'),
  author: z.string().max(500).nullable().optional(),
  collection: z.string().max(255).nullable().optional(),
  coverBase64: z.string().optional(),
  type: z.string().max(32).optional(),
  language: z.string().max(32).optional(),
})

export type TocItemDomain = z.infer<typeof TocItemSchema>
export type BookStatsDomain = z.infer<typeof BookStatsSchema>
export type BookDomain = z.infer<typeof BookSchema>
export type PublicBooksResponseDomain = z.infer<typeof PublicBooksResponseSchema>
export type PageDictEntryDomain = z.infer<typeof PageDictEntrySchema>
export type OcrBlockDomain = z.infer<typeof OcrBlockSchema>
export type PagePayloadDomain = z.infer<typeof PagePayloadSchema>
export type UpdateBookDto = z.infer<typeof UpdateBookSchema>
export type UpdateStatsDto = z.infer<typeof UpdateStatsSchema>
export type CreateCustomBookDto = z.infer<typeof CreateCustomBookSchema>

export const BookMetadataSuggestionSchema = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  author: z.string().trim().min(1).max(500).optional(),
  language: z.enum(['en', 'zh', 'ru', 'ja']).optional(),
  series: z.string().trim().min(1).max(255).optional(),
  seriesNumber: z.number().int().positive().max(9999).optional(),
  textDirection: z.enum(['ltr', 'rtl', 'v_rtl']).optional(),
})
export type BookMetadataSuggestion = z.infer<typeof BookMetadataSuggestionSchema>
