import type { LearningBook, ReadingProfile } from '@injurka/insight-book-plugin-api'
import { z } from 'zod'

export const settingsSchema = z.object({
  showDifficulty: z.boolean().default(true),
  showPercent: z.boolean().default(true),
  showTime: z.boolean().default(true),
  fsrs: z.boolean().default(true),
  hideNames: z.boolean().default(true),
  today: z.boolean().default(true),
  limit: z.number().int().min(1).max(30).default(10),
  speed: z.number().min(10).max(1000).default(100),
})

export const journalSchema = z.object({
  settings: settingsSchema.prefault({}),
  changed: z.number().default(0),
  marks: z.record(z.string(), z.object({
    at: z.number(),
    value: z.enum(['known', 'learning', 'auto']),
  })).default({}),
  history: z.record(z.string(), z.object({
    at: z.number(),
    title: z.string(),
    language: z.string(),
    known: z.number(),
    unique: z.number(),
  })).default({}),
  pace: z.record(z.string(), z.object({ tokens: z.number(), seconds: z.number(), at: z.number() })).default({}),
})

export type InsightJournal = z.infer<typeof journalSchema>
export type InsightSettings = z.infer<typeof settingsSchema>
type Entry = ReadingProfile['words'][number]
export type Knowledge = 'known' | 'saved' | 'weak' | 'unknown'

export interface ChapterWord {
  word: string
  page: number
  status: Knowledge
  count: number
  forms?: string[]
  inDictionary: boolean
  functional?: boolean
  translation?: string | null
}

export function mergeInsights(local: InsightJournal, remote: InsightJournal): InsightJournal {
  const merged = local.changed >= remote.changed ? local : remote

  return {
    ...merged,
    marks: mergeEntries(local.marks, remote.marks),
    history: mergeEntries(local.history, remote.history),
    pace: mergeEntries(local.pace, remote.pace),
  }
}

function mergeEntries<T extends { at: number }>(local: Record<string, T>, remote: Record<string, T>) {
  const result = { ...local }

  for (const [key, row] of Object.entries(remote)) {
    if (!result[key] || result[key].at < row.at)
      result[key] = row
  }

  return result
}

export function classify(entry: Entry, language: string, journal: InsightJournal): Knowledge {
  const mark = journal.marks[`${language}:${entry.word}`]?.value

  if (mark === 'known')
    return 'known'

  return classifyCard(entry.card, journal.settings.fsrs)
}

function classifyCard(card: Entry['card'], fsrs: boolean): Knowledge {
  if (!card)
    return 'unknown'

  if (fsrs) {
    if (card.state === 3 || (card.lapses >= 2 && card.lapses * 3 >= card.reps))
      return 'weak'

    if (card.state === 2 && card.reps >= 3 && card.stability >= 7)
      return 'known'
  }

  return 'saved'
}

function validPage(page: number, total: number) {
  return Number.isInteger(page) && page > 0 && page <= total
}

export function ranges(book: LearningBook) {
  const titles = new Map<number, string>()

  for (const { pageNum, title } of book.toc ?? []) {
    if (pageNum && validPage(pageNum, book.totalPages) && !titles.has(pageNum))
      titles.set(pageNum, title)
  }

  if (!titles.has(1) && book.totalPages > 0)
    titles.set(1, titles.size ? '' : book.title)

  return [...titles].sort(([a], [b]) => a - b).map(([first, title], index, entries) => ({
    first,
    last: (entries[index + 1]?.[0] ?? book.totalPages + 1) - 1,
    title,
  }))
}

const weight = { known: 0, saved: 1, weak: 2, unknown: 1 }

function priority(word: ChapterWord) {
  // Retain function words in statistics, but favour vocabulary with meaning for preparation.
  const penalty = word.functional && word.status === 'unknown' ? 0.05 : 1

  return weight[word.status] * word.count * penalty
}

function chapterIndex(book: LearningBook, profile: ReadingProfile, chapters = ranges(book)) {
  const byPage = new Map<number, number>()
  const covered = new Set(profile.covered)
  const results = chapters.map(({ first, last, title }, index) => {
    let pages = 0

    for (let page = first; page <= last; page++) {
      if (covered.has(page))
        pages++

      byPage.set(page, index)
    }

    return {
      first,
      last,
      title,
      pages,
      total: 0,
      words: [] as ChapterWord[],
      counts: { known: 0, weak: 0, saved: 0, unknown: 0 },
      pageCounts: new Map<number, { total: number, difficult: number }>(),
    }
  })

  return { byPage, results }
}

function pace(journal: InsightJournal, profile: ReadingProfile) {
  const speed = journal.pace[profile.language]

  return speed?.seconds >= 60
    ? Math.max(10, Math.min(1000, speed.tokens * 60 / speed.seconds))
    : journal.settings.speed
}

function countWord(
  entry: Entry,
  status: Knowledge,
  { byPage, results }: ReturnType<typeof chapterIndex>,
  translation?: string,
) {
  const grouped = new Map<number, ChapterWord>()

  for (const [page, count] of entry.pages) {
    const index = byPage.get(page)

    if (index === undefined)
      continue

    const chapter = results[index]
    const pageCount = chapter.pageCounts.get(page) ?? { total: 0, difficult: 0 }
    pageCount.total += count

    if (status === 'weak' || status === 'saved')
      pageCount.difficult += count

    chapter.pageCounts.set(page, pageCount)
    chapter.total += count
    const previous = grouped.get(index)

    if (previous) {
      previous.count += count
      continue
    }

    const word = {
      word: entry.word,
      forms: entry.forms,
      inDictionary: !!entry.card || !!translation,
      functional: entry.functional,
      status,
      count,
      page,
      translation: entry.card?.translation ?? translation,
    }
    chapter.counts[status]++
    chapter.words.push(word)
    grouped.set(index, word)
  }
}

export function describeBook(
  book: LearningBook,
  profile: ReadingProfile,
  journal: InsightJournal,
  added?: ReadonlyMap<string, string>,
  sections = ranges(book),
) {
  const index = chapterIndex(book, profile, sections)
  const wordsPerMinute = pace(journal, profile)
  let known = 0
  let unique = 0

  for (const entry of profile.words) {
    if (entry.name && journal.settings.hideNames)
      continue

    const translation = added?.get(entry.word)
    const evidence = classify(entry, profile.language, journal)
    const status = translation && evidence === 'unknown' ? 'saved' : evidence
    unique++

    if (status === 'known')
      known++

    countWord(
      entry,
      status,
      index,
      translation,
    )
  }

  return {
    known,
    unique,
    wordsPerMinute,
    chapters: index.results.map((item) => {
      const { counts, words } = item
      const assessed = words.length - counts.unknown
      const percent = words.length ? Math.round(counts.known / words.length * 100) : null
      // Missing vocabulary evidence is not a failed answer. With sparse evidence, avoid a difficulty claim.
      const evidence = assessed >= Math.min(5, words.length) && assessed >= words.length * 0.3 && assessed > 0
      const knownRatio = counts.known / assessed
      const difficulty = !evidence ? 'insufficient' : knownRatio >= 0.95 ? 'easy' : knownRatio >= 0.8 ? 'medium' : 'hard'
      const recommendations = words.filter(word => word.status !== 'known')
        .sort((a, b) => priority(b) - priority(a) || a.page - b.page)
        .slice(0, journal.settings.limit)
      const hardest = [...item.pageCounts].filter(([, value]) => value.difficult).sort(([, a], [, b]) => b.difficult / b.total - a.difficult / a.total).slice(0, 3).map(([page]) => page)

      return {
        ...item,
        percent,
        difficulty,
        recommendations,
        hardest,
        minutes: Math.ceil(item.total / wordsPerMinute),
      }
    }),
  }
}
export type Chapter = ReturnType<typeof describeBook>['chapters'][number]
