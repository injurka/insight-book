import { expect, it } from 'bun:test'
import { bookDescriptions, BookSchema, UpdateBookSchema, UpdateStatsSchema } from './book'

it('retains the saved title for conflict checks and validates the replacement independently', () => {
  for (const title of ['', '   ', 'X'.repeat(501)]) {
    const saved = BookSchema.parse({ title, id: 1, createdAt: '2026-01-01' })
    expect(saved.title).toBe(title)
    expect(UpdateBookSchema.safeParse({ title }).success).toBe(false)
    const edit = { title: 'Revised', expected: { title: saved.title } }
    expect(UpdateBookSchema.parse(edit)).toEqual(edit)
  }
})

it('keeps plain text and previously stored translations while validating localized patches', () => {
  expect(bookDescriptions('Описание')).toEqual({ ru: 'Описание', en: '', zh: '' })
  expect(bookDescriptions('{"fr":"Texte","en":"Text"}')).toMatchObject({ fr: 'Texte', en: 'Text' })
  const patch = { descriptionByLang: { en: '' }, expected: { descriptionByLang: { en: 'Text' } } }
  expect(UpdateStatsSchema.parse(patch)).toEqual(patch)
  expect(UpdateStatsSchema.safeParse({ ...patch, description: 'Full replacement' }).success).toBe(false)
  expect(UpdateStatsSchema.safeParse({ descriptionByLang: { unknown: 'Invalid language' } }).success).toBe(false)
})
