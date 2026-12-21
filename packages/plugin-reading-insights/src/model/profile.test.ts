import type { LearningBook, ReadingProfile } from '@injurka/insight-book-plugin-api'
import { describe, expect, it } from 'bun:test'
import { classify, describeBook, journalSchema, mergeInsights, ranges } from './profile'

const book: LearningBook = {
  id: 8,
  language: 'en',
  currentPage: 1,
  title: 'Story',
  totalPages: 4,
  toc: [{ title: 'Two', pageNum: 3 }, { title: 'One', pageNum: 1 }, { title: 'Duplicate', pageNum: 3 }, { title: 'End', pageNum: 5 }],
}
const card = {
  word: 'sun',
  id: 1,
  translation: 'солнце',
  state: 2,
  reps: 6,
  stability: 12,
  lapses: 0,
}
const profile: ReadingProfile = {
  language: 'en',
  totalPages: 4,
  covered: [1, 2, 4],
  words: [
    { word: 'sun', name: false, card, pages: [[1, 1], [2, 3], [4, 1]] },
    { word: 'sky', name: false, pages: [[1, 2], [4, 4]] },
    { word: 'wind', name: false, card: { ...card, id: 2, word: 'wind', lapses: 3 }, pages: [[4, 3]] },
    { word: 'leo', name: true, pages: [[1, 7]] },
  ],
}

describe('Reading Insights', () => {
  it('normalizes duplicate, unsorted and missing chapter boundaries', () => {
    expect(ranges(book).map(item => [item.title, item.first, item.last])).toEqual([['One', 1, 2], ['Two', 3, 4]])
    expect(ranges({ ...book, toc: [] })).toEqual([{ title: 'Story', first: 1, last: 4 }])
    expect(ranges({ ...book, totalPages: 0 })).toEqual([])
  })

  it('limits page practice and statistics to the selected page without a TOC', () => {
    const result = describeBook(
      { ...book, toc: [] },
      profile,
      journalSchema.parse({}),
      undefined,
      [{ first: 2, last: 2, title: '' }],
    )
    const [page] = result.chapters
    expect(page.total).toBe(3)
    expect(page.words.map(item => item.word)).toEqual(['sun'])
    expect(page.recommendations).toHaveLength(0)
  })

  it('counts unique words once per chapter while retaining page frequencies and OCR gaps', () => {
    const result = describeBook(book, profile, journalSchema.parse({}))
    expect(result).toMatchObject({ unique: 3, known: 1 })
    expect(result.chapters[0]).toMatchObject({ total: 6, percent: 50, pages: 2, difficulty: 'insufficient' })
    expect(result.chapters[1]).toMatchObject({ total: 8, pages: 1, hardest: [4] })
    expect(result.chapters[1].recommendations.map(item => item.word)).toEqual(['wind', 'sky'])
    expect(result.chapters[0].words[0].count).toBe(4)
  })

  it('ignores legacy learning labels and counts only real dictionary additions', () => {
    const state = journalSchema.parse({ marks: { 'en:sky': { value: 'learning', at: 1 } } })
    expect(classify(profile.words[1], 'en', state)).toBe('unknown')
    const result = describeBook(
      book,
      profile,
      state,
      new Map([['sky', 'небо']]),
    )
    expect(result.chapters[0].words[1]).toMatchObject({ status: 'saved', inDictionary: true, translation: 'небо' })
    expect(result.chapters[1].counts.saved).toBe(1)
  })

  it('keeps missing evidence separate, supports explicit marks, reset, pace and optional FSRS', () => {
    const state = journalSchema.parse({ settings: { hideNames: false, fsrs: false }, pace: { en: { tokens: 90, seconds: 120, at: 1 } } })
    expect(profile.words.map(entry => classify(entry, 'en', state))).toEqual(['saved', 'unknown', 'saved', 'unknown'])
    state.settings.fsrs = true
    expect(profile.words.map(entry => classify(entry, 'en', state))).toEqual(['known', 'unknown', 'weak', 'unknown'])
    state.marks['en:sky'] = { value: 'known', at: 1 }
    state.marks['en:leo'] = { value: 'known', at: 1 }
    const result = describeBook(book, profile, state)
    expect(result.wordsPerMinute).toBe(45)
    expect(result.chapters[0]).toMatchObject({ difficulty: 'easy', percent: 100 })
    const remote = journalSchema.parse({ marks: { 'en:sky': { value: 'auto', at: 2 } } })
    expect(classify(profile.words[1], 'en', mergeInsights(state, remote))).toBe('unknown')
    expect(classify(profile.words[1], 'zh', state)).toBe('unknown')
  })
})
