import type { RawDailyActivityRow, RawTokenUsageRow, RawUserBaseRow, RawUserBooksAgg, RawUserCountAgg, RawUserDictionaryAgg, RawUserHighlightAgg, RawUserProgressAgg, RawUserQuizAgg } from '../repositories/admin-analytics.repository'
import type { UserLifecycleSegment } from '../types/admin-analytics'

const MS_PER_DAY = 24 * 60 * 60 * 1000
const ACTIVE_WINDOW_DAYS = 7
const COOLING_WINDOW_DAYS = 30
export const ACTIVATION_MIN_SECONDS = 60

export interface PricingEntry {
  input: number
  output: number
}

export interface ComputedUserEngagement {
  user: RawUserBaseRow
  lastActiveAt: string | null
  segment: UserLifecycleSegment
  booksCount: number
  progressCount: number
  maxPage: number
  wordsCount: number
  learnedWords: number
  reviewedWords: number
  pagesRead: number
  wordsAdded: number
  wordsReviewed: number
  totalActiveSeconds: number
  totalReadingSeconds: number
  totalSrsSeconds: number
  highlightsCount: number
  quizzesCompleted: number
  pluginsCount: number
  pushEnabled: boolean
  usedAi: boolean
  activeDates: Set<string>
  funnel: {
    registered: boolean
    addedBook: boolean
    readPages: boolean
    usedAiOrDict: boolean
    trainedSrs: boolean
    retained: boolean
  }
}

/**
 * Extracts UTC calendar date YYYY-MM-DD from ISO, SQLite datetime, or date-only strings.
 */
export function toUtcDateStr(value: string | Date | null | undefined): string | null {
  if (!value)
    return null

  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10)

  const trimmed = value.trim()

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed))
    return trimmed

  const normalized = trimmed.includes('T') ? trimmed : `${trimmed.replace(' ', 'T')}Z`
  const parsed = new Date(normalized)

  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10)
}

/**
 * Normalizes SQLite / ISO / YYYY-MM-DD timestamps into comparable UTC epoch ms and ISO string.
 */
export function normalizeTimestamp(value: string | null | undefined): { iso: string, ms: number, isDateOnly: boolean } | null {
  if (!value)
    return null

  const trimmed = value.trim()

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const ms = Date.parse(`${trimmed}T00:00:00.000Z`)

    return Number.isNaN(ms) ? null : { iso: `${trimmed}T00:00:00.000Z`, ms, isDateOnly: true }
  }

  const withT = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T')
  const withTz = /z|[+-]\d{2}:?\d{2}$/i.test(withT) ? withT : `${withT}Z`
  const ms = Date.parse(withTz)

  return Number.isNaN(ms) ? null : { iso: new Date(ms).toISOString(), ms, isDateOnly: false }
}

/**
 * Picks the latest timestamp across mixed full ISO and date-only sources.
 * If a full timestamp and a date-only marker fall on the same day, the full timestamp wins.
 */
export function pickLatestTimestamp(candidates: Array<string | null | undefined>): string | null {
  let best: { iso: string, ms: number, isDateOnly: boolean, date: string } | null = null

  for (const candidate of candidates) {
    const parsed = normalizeTimestamp(candidate)

    if (!parsed)
      continue

    const date = parsed.iso.slice(0, 10)

    if (!best) {
      best = { ...parsed, date }
      continue
    }

    if (date > best.date) {
      best = { ...parsed, date }
    }
    else if (date === best.date) {
      if (best.isDateOnly && !parsed.isDateOnly) {
        best = { ...parsed, date }
      }
      else if (best.isDateOnly === parsed.isDateOnly && parsed.ms > best.ms) {
        best = { ...parsed, date }
      }
    }
  }

  return best?.iso ?? null
}

/**
 * Calendar day difference between two YYYY-MM-DD strings (later - earlier).
 */
export function daysBetweenDates(earlierDateStr: string, laterDateStr: string): number {
  const earlierMs = Date.parse(`${earlierDateStr}T00:00:00.000Z`)
  const laterMs = Date.parse(`${laterDateStr}T00:00:00.000Z`)

  return Math.round((laterMs - earlierMs) / MS_PER_DAY)
}

/**
 * Shifts a YYYY-MM-DD string by `deltaDays`.
 */
export function shiftDateStr(baseDateStr: string, deltaDays: number): string {
  const ms = Date.parse(`${baseDateStr}T00:00:00.000Z`) + deltaDays * MS_PER_DAY

  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * Classifies a user into lifecycle segments using activation signals + recency.
 */
export function classifyUserSegment(params: {
  hasActivationSignal: boolean
  lastActiveAt: string | null
  todayDateStr: string
}): UserLifecycleSegment {
  if (!params.hasActivationSignal)
    return 'never_activated'

  const lastDate = toUtcDateStr(params.lastActiveAt)

  if (!lastDate)
    return 'inactive'

  const diffDays = daysBetweenDates(lastDate, params.todayDateStr)

  if (diffDays <= ACTIVE_WINDOW_DAYS)
    return 'active'

  if (diffDays <= COOLING_WINDOW_DAYS)
    return 'cooling'

  return 'inactive'
}

/**
 * Calculates current streak (ending today or yesterday) and longest streak from a set of YYYY-MM-DD dates.
 */
export function calculateStreaks(activeDates: Iterable<string>, todayDateStr: string): { currentStreak: number, longestStreak: number } {
  const sorted = Array.from(new Set(activeDates)).sort()

  if (sorted.length === 0)
    return { currentStreak: 0, longestStreak: 0 }

  let longestStreak = 1
  let run = 1

  for (let i = 1; i < sorted.length; i++) {
    if (daysBetweenDates(sorted[i - 1], sorted[i]) === 1) {
      run++

      if (run > longestStreak)
        longestStreak = run
    }
    else {
      run = 1
    }
  }

  const lastDate = sorted[sorted.length - 1]
  const daysFromToday = daysBetweenDates(lastDate, todayDateStr)

  if (daysFromToday > 1)
    return { currentStreak: 0, longestStreak }

  let currentStreak = 1

  for (let i = sorted.length - 1; i > 0; i--) {
    if (daysBetweenDates(sorted[i - 1], sorted[i]) === 1)
      currentStreak++
    else
      break
  }

  return { currentStreak, longestStreak }
}

export function calculateLlmCost(rows: Array<{ model: string, inputTokens: number, outputTokens: number }>, pricing: Record<string, PricingEntry>): number {
  let total = 0

  for (const row of rows) {
    const rate = pricing[row.model]

    if (!rate)
      continue

    total += (row.inputTokens / 1_000_000) * rate.input + (row.outputTokens / 1_000_000) * rate.output
  }

  return total
}

function toRecordMap<T extends { userId: number }>(rows: T[]): Map<number, T> {
  const map = new Map<number, T>()

  for (const row of rows)
    map.set(row.userId, row)

  return map
}

export interface AnalyticsRawDataset {
  users: RawUserBaseRow[]
  dailyActivity: RawDailyActivityRow[]
  books: RawUserBooksAgg[]
  progress: RawUserProgressAgg[]
  dictionary: RawUserDictionaryAgg[]
  tokenUsage: RawTokenUsageRow[]
  highlights: RawUserHighlightAgg[]
  quizzes: RawUserQuizAgg[]
  plugins: RawUserCountAgg[]
  push: RawUserCountAgg[]
}

export function buildUserEngagements(dataset: AnalyticsRawDataset, todayDateStr: string): ComputedUserEngagement[] {
  const booksMap = toRecordMap(dataset.books)
  const progressMap = toRecordMap(dataset.progress)
  const dictMap = toRecordMap(dataset.dictionary)
  const highlightsMap = toRecordMap(dataset.highlights)
  const quizMap = toRecordMap(dataset.quizzes)
  const pluginsMap = toRecordMap(dataset.plugins)
  const pushMap = toRecordMap(dataset.push)

  const dailyByUser = new Map<number, RawDailyActivityRow[]>()

  for (const row of dataset.dailyActivity) {
    const list = dailyByUser.get(row.userId)

    if (list)
      list.push(row)
    else
      dailyByUser.set(row.userId, [row])
  }

  const tokensByUser = new Map<number, RawTokenUsageRow[]>()

  for (const row of dataset.tokenUsage) {
    const list = tokensByUser.get(row.userId)

    if (list)
      list.push(row)
    else
      tokensByUser.set(row.userId, [row])
  }

  return dataset.users.map((user) => {
    const dailyRows = dailyByUser.get(user.id) ?? []
    const tokenRows = tokensByUser.get(user.id) ?? []
    const bookAgg = booksMap.get(user.id)
    const progAgg = progressMap.get(user.id)
    const dictAgg = dictMap.get(user.id)
    const hlAgg = highlightsMap.get(user.id)
    const quizAgg = quizMap.get(user.id)
    const pluginAgg = pluginsMap.get(user.id)
    const pushAgg = pushMap.get(user.id)

    let pagesRead = 0
    let wordsAdded = 0
    let wordsReviewed = 0
    let totalActiveSeconds = 0
    let totalReadingSeconds = 0
    let totalSrsSeconds = 0
    let latestDailyDate: string | null = null
    const activeDates = new Set<string>()

    for (const row of dailyRows) {
      pagesRead += row.pagesRead
      wordsAdded += row.wordsAdded
      wordsReviewed += row.wordsReviewed
      totalActiveSeconds += row.activeSeconds
      totalReadingSeconds += row.readingSeconds
      totalSrsSeconds += row.srsSeconds

      const hasDayAction = row.pagesRead > 0 || row.wordsAdded > 0 || row.wordsReviewed > 0 || row.activeSeconds > 0

      if (hasDayAction) {
        activeDates.add(row.date)

        if (!latestDailyDate || row.date > latestDailyDate)
          latestDailyDate = row.date
      }
    }

    let latestTokenDate: string | null = null

    for (const row of tokenRows) {
      if (row.inputTokens > 0 || row.outputTokens > 0) {
        activeDates.add(row.date)

        if (!latestTokenDate || row.date > latestTokenDate)
          latestTokenDate = row.date
      }
    }

    const userLastActiveDate = toUtcDateStr(user.lastActiveAt)

    if (userLastActiveDate)
      activeDates.add(userLastActiveDate)

    const progDate = toUtcDateStr(progAgg?.lastUpdatedAt)

    if (progDate)
      activeDates.add(progDate)

    const dictDate = toUtcDateStr(dictAgg?.lastUpdatedAt)

    if (dictDate)
      activeDates.add(dictDate)

    const lastActiveAt = pickLatestTimestamp([
      user.lastActiveAt,
      latestDailyDate,
      latestTokenDate,
      progAgg?.lastUpdatedAt,
      dictAgg?.lastUpdatedAt,
      hlAgg?.lastCreatedAt,
      quizAgg?.lastUpdatedAt,
    ])

    const booksCount = bookAgg?.booksCount ?? 0
    const progressCount = progAgg?.progressCount ?? 0
    const maxPage = progAgg?.maxPage ?? 0
    const wordsCount = dictAgg?.totalWords ?? 0
    const learnedWords = dictAgg?.learnedWords ?? 0
    const reviewedWords = dictAgg?.reviewedWords ?? 0
    const highlightsCount = hlAgg?.count ?? 0
    const quizzesCompleted = quizAgg?.completedCount ?? 0
    const pluginsCount = pluginAgg?.count ?? 0
    const pushEnabled = (pushAgg?.count ?? 0) > 0
    const usedAi = tokenRows.length > 0

    const addedBook = booksCount > 0 || progressCount > 0
    const readPages = pagesRead > 0 || maxPage > 1 || totalReadingSeconds >= 30
    const usedAiOrDict = usedAi || wordsCount > 0 || wordsAdded > 0
    const trainedSrs = wordsReviewed > 0 || reviewedWords > 0 || totalSrsSeconds >= 30
    const retained = activeDates.size >= 2

    const hasActivationSignal = addedBook || readPages || usedAiOrDict || trainedSrs || totalActiveSeconds >= ACTIVATION_MIN_SECONDS

    const segment = classifyUserSegment({
      hasActivationSignal,
      lastActiveAt,
      todayDateStr,
    })

    return {
      user,
      lastActiveAt,
      segment,
      booksCount,
      progressCount,
      maxPage,
      wordsCount,
      learnedWords,
      reviewedWords,
      pagesRead,
      wordsAdded,
      wordsReviewed,
      totalActiveSeconds,
      totalReadingSeconds,
      totalSrsSeconds,
      highlightsCount,
      quizzesCompleted,
      pluginsCount,
      pushEnabled,
      usedAi,
      activeDates,
      funnel: {
        registered: true,
        addedBook,
        readPages,
        usedAiOrDict,
        trainedSrs,
        retained,
      },
    }
  })
}
