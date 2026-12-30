import { DictionaryPageSchema } from '@injurka/insight-book-contracts'
import { z } from 'zod'

/** Preserve the original server cursor when local edits hide the last item of a page. */
export const CachedDictionaryPageSchema = DictionaryPageSchema.extend({
  nextCursor: z.object({ id: z.number(), updatedAt: z.string() }).optional(),
})
export type DictionaryPage = z.infer<typeof CachedDictionaryPageSchema>

export type {
  CatalogDeckDomain,
  CatalogWordDomain,
  DictDeckDomain,
  DictionaryPageOptions,
  PromptItemDomain,
  UserDictItemDomain,
  WordEncounterDomain,
} from '@injurka/insight-book-contracts'
export {
  CatalogDeckSchema,
  CatalogWordSchema,
  DictDeckSchema,
  DictionaryPageSchema,
  PromptItemSchema,
  UserDictItemSchema,
  WordEncounterSchema,
} from '@injurka/insight-book-contracts'
