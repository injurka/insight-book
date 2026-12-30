import type { UpdateStatsDto } from '@injurka/insight-book-contracts'
import type { books, bookStats } from '../db/schema'
import { bookDescriptions, BookStatsSchema, DESCRIPTION_LANGS, isBookPublished } from '@injurka/insight-book-contracts'
import { ERROR_CODES } from '../constants/error-codes'
import { AppError } from '../utils/errors'

type BookIdentity = Pick<typeof books.$inferSelect, 'userId' | 'publicStatus' | 'isPublic'>

export function assertEditableBook<T extends BookIdentity>(book: T | undefined, userId: number): asserts book is T {
  if (!book || book.userId !== userId)
    throw new AppError(403, ERROR_CODES.BOOK.ACCESS_DENIED, 'Access denied')

  if (isBookPublished(book))
    throw new AppError(403, ERROR_CODES.BOOK.CANNOT_EDIT_PUBLIC, 'Cannot edit public book')
}

function checkField(current: string, expected: string | undefined, value: string | undefined) {
  if (value !== undefined && expected !== undefined && current !== expected && current !== value)
    throw new AppError(409, ERROR_CODES.BOOK.EDIT_CONFLICT, 'The same book field has changed')
}

// Annotations are stored in one column, but each language is edited independently.
function mergeDescriptions(raw: string, body: UpdateStatsDto) {
  const { descriptionByLang, description, expected } = body

  if (!descriptionByLang || !Object.keys(descriptionByLang).length) {
    checkField(raw, expected?.description, description)

    return description
  }

  const current = bookDescriptions(raw)

  for (const lang of DESCRIPTION_LANGS)
    checkField(current[lang], expected?.descriptionByLang?.[lang], descriptionByLang[lang])

  const merged = { ...current, ...descriptionByLang }

  return Object.values(merged).some(value => value.trim()) ? JSON.stringify(merged) : ''
}

export function statsPatch(current: typeof bookStats.$inferSelect | undefined, body: UpdateStatsDto) {
  const { difficulty, tags, expected } = body
  const description = mergeDescriptions(current?.description ?? '', body)

  if (description === undefined && difficulty === undefined && tags === undefined)
    throw new AppError(400, ERROR_CODES.SYSTEM.NO_DATA_TO_UPDATE, 'No data to update')

  checkField(current?.difficulty ?? '', expected?.difficulty, difficulty)
  const savedTags = BookStatsSchema.shape.tags.parse(current?.tags)
  checkField(JSON.stringify(savedTags), JSON.stringify(expected?.tags), JSON.stringify(tags))

  return { description, difficulty, tags: JSON.stringify(tags) }
}
