import type { RawTokenUsageRow, RawUserBaseRow } from '../repositories/admin-analytics.repository'
import type { AdminAnalyticsOverview, AdminUserDetailedAnalytics, AdminUserSortBy, SortDirection, UserAnalyticsSummaryFields, UserFunnelStepStatus, UserHeatmapDay, UserLanguageStat, UserLifecycleSegment, UserLlmActionUsage, UserLlmModelUsage, UserLlmPeriodBreakdown } from '../types/admin-analytics'
import type { AnalyticsRawDataset, PricingEntry } from './user-engagement'
import { ERROR_CODES } from '../constants/error-codes'
import { adminAnalyticsRepository } from '../repositories/admin-analytics.repository'
import { userRepository } from '../repositories/user.repository'
import { getAiConfig } from '../utils/ai-config'
import { AppError } from '../utils/errors'
import { aiReport } from './admin-reports.service'
import { adminService } from './admin.service'
import { computeAnalyticsOverview } from './analytics-overview'
import { ACTIVATION_MIN_SECONDS, buildUserEngagements, calculateLlmCost, calculateStreaks, classifyUserSegment, normalizeTimestamp, pickLatestTimestamp, shiftDateStr, toUtcDateStr } from './user-engagement'

export { computeAnalyticsOverview }
export type { AnalyticsRawDataset, ComputedUserEngagement } from './user-engagement'
export {
  buildUserEngagements,
  calculateLlmCost,
  calculateStreaks,
  classifyUserSegment,
  daysBetweenDates,
  normalizeTimestamp,
  pickLatestTimestamp,
  shiftDateStr,
  toUtcDateStr,
} from './user-engagement'

const DATASET_CACHE_TTL_MS = 15_000

function buildLlmPeriodBreakdown(rows: RawTokenUsageRow[], pricing: Record<string, PricingEntry>): UserLlmPeriodBreakdown {
  let totalInputTokens = 0
  let totalOutputTokens = 0
  let totalCost = 0
  const actionMap = new Map<string, UserLlmActionUsage>()
  const modelMap = new Map<string, UserLlmModelUsage>()

  for (const row of rows) {
    const cost = calculateLlmCost([row], pricing)
    totalInputTokens += row.inputTokens
    totalOutputTokens += row.outputTokens
    totalCost += cost

    const prevAction = actionMap.get(row.action)

    if (prevAction) {
      prevAction.inputTokens += row.inputTokens
      prevAction.outputTokens += row.outputTokens
      prevAction.cost += cost
    }
    else {
      actionMap.set(row.action, {
        action: row.action,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cost,
      })
    }

    const modelKey = row.model || 'unknown'
    const prevModel = modelMap.get(modelKey)

    if (prevModel) {
      prevModel.inputTokens += row.inputTokens
      prevModel.outputTokens += row.outputTokens
      prevModel.cost += cost
    }
    else {
      modelMap.set(modelKey, {
        model: modelKey,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cost,
      })
    }
  }

  const byAction = Array.from(actionMap.values())
    .map(entry => ({ ...entry, cost: Number(entry.cost.toFixed(4)) }))
    .sort((a, b) => (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens))

  const byModel = Array.from(modelMap.values())
    .map(entry => ({ ...entry, cost: Number(entry.cost.toFixed(4)) }))
    .sort((a, b) => (b.cost - a.cost) || ((b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens)))

  return {
    totalCost: Number(totalCost.toFixed(4)),
    totalInputTokens,
    totalOutputTokens,
    byAction,
    byModel,
  }
}

function buildUserLanguageStats(bookLangs: Array<{ language: string, booksCount: number }>, dictLangs: Array<{ language: string, totalWords: number, learnedWords: number }>): UserLanguageStat[] {
  const map = new Map<string, UserLanguageStat>()

  const getOrCreate = (rawLang: string): UserLanguageStat => {
    const language = (rawLang || 'unknown').toLowerCase()
    const existing = map.get(language)

    if (existing)
      return existing

    const created: UserLanguageStat = { language, booksCount: 0, wordsCount: 0, learnedWords: 0 }
    map.set(language, created)

    return created
  }

  for (const row of bookLangs)
    getOrCreate(row.language).booksCount += row.booksCount

  for (const row of dictLangs) {
    const item = getOrCreate(row.language)
    item.wordsCount += row.totalWords
    item.learnedWords += row.learnedWords
  }

  return Array.from(map.values())
    .sort((a, b) => (b.wordsCount - a.wordsCount) || (b.booksCount - a.booksCount))
}

function extractUserEventSignals(rows: Array<{ event: string, meta: Record<string, string | number | boolean | null> | null }>): {
  readingSecondsByBook: Map<number, number>
  pwaInstalled: boolean
  hasCustomLlm: boolean
} {
  const readingSecondsByBook = new Map<number, number>()
  let pwaInstalled = false
  let hasCustomLlm = false

  for (const row of rows) {
    if (row.event === 'pwa_installed') {
      pwaInstalled = true
    }
    else if (row.event === 'custom_llm_enabled') {
      const enabled = row.meta?.enabled
      hasCustomLlm = enabled === true || enabled === 'yes' || enabled === 1
    }
    else if (row.event === 'reading_session_ended') {
      const bookId = row.meta?.bookId ?? row.meta?.book_id
      const duration = row.meta?.duration_seconds

      if (typeof bookId === 'number' && typeof duration === 'number' && duration > 0)
        readingSecondsByBook.set(bookId, (readingSecondsByBook.get(bookId) ?? 0) + Math.round(duration))
    }
  }

  return { readingSecondsByBook, pwaInstalled, hasCustomLlm }
}

export class AdminAnalyticsService {
  private cachedDataset: { data: AnalyticsRawDataset, loadedAt: number } | null = null
  private inFlightDataset: Promise<AnalyticsRawDataset> | null = null

  private readonly summaries = new WeakMap<AnalyticsRawDataset, {
    day: string
    rows: ReturnType<typeof buildUserEngagements>
    sorted?: { key: string, rows: ReturnType<typeof buildUserEngagements> }
  }>()

  private getSummary(dataset: AnalyticsRawDataset) {
    const day = toUtcDateStr(new Date())!
    let summary = this.summaries.get(dataset)

    if (!summary || summary.day !== day) {
      summary = { day, rows: buildUserEngagements(dataset, day) }
      this.summaries.set(dataset, summary)
    }

    return summary
  }

  invalidateCache(): void {
    this.cachedDataset = null
    this.inFlightDataset = null
  }

  private async fetchDataset(pageUsers?: RawUserBaseRow[]): Promise<AnalyticsRawDataset> {
    const ids = pageUsers?.map(user => user.id)
    const [
      users,
      dailyActivity,
      books,
      progress,
      dictionary,
      tokenUsage,
      highlights,
      quizzes,
      plugins,
      push,
    ] = await Promise.all([
      pageUsers ?? adminAnalyticsRepository.getAllUsersBase(),
      adminAnalyticsRepository.getAllDailyActivity(ids),
      adminAnalyticsRepository.getBooksAggByUser(ids),
      adminAnalyticsRepository.getReadingProgressAggByUser(ids),
      adminAnalyticsRepository.getDictionaryAggByUser(ids),
      adminAnalyticsRepository.getAllTokenUsage(ids),
      adminAnalyticsRepository.getHighlightsAggByUser(ids),
      adminAnalyticsRepository.getQuizAggByUser(ids),
      adminAnalyticsRepository.getPluginsAggByUser(ids),
      adminAnalyticsRepository.getPushAggByUser(ids),
    ])

    const data: AnalyticsRawDataset = {
      users,
      dailyActivity,
      books,
      progress,
      dictionary,
      tokenUsage,
      highlights,
      quizzes,
      plugins,
      push,
    }

    return data
  }

  private async loadDataset(): Promise<AnalyticsRawDataset> {
    const now = Date.now()

    if (this.cachedDataset && (now - this.cachedDataset.loadedAt) < DATASET_CACHE_TTL_MS) {
      return this.cachedDataset.data
    }

    if (this.inFlightDataset) {
      return this.inFlightDataset
    }

    const loading = this.fetchDataset()
    this.inFlightDataset = loading

    try {
      const data = await loading

      if (this.inFlightDataset === loading)
        this.cachedDataset = { data, loadedAt: Date.now() }

      return data
    }
    finally {
      if (this.inFlightDataset === loading)
        this.inFlightDataset = null
    }
  }

  async getAiReport(userId: number, days: number) {
    await adminService.assertAdmin(userId)
    const dataset = await this.loadDataset()
    const activity = this.getSummary(dataset).rows.map(r => r.activeDates)

    return aiReport([7, 30, 90].includes(days) ? days : 30, activity)
  }

  async getOverview(adminUserId: number, requestedDays: number = 30): Promise<AdminAnalyticsOverview> {
    await adminService.assertAdmin(adminUserId)

    const allowedDays = [7, 30, 90]
    const periodDays = allowedDays.includes(requestedDays) ? requestedDays : 30
    const dataset = await this.loadDataset()
    const pricing = getAiConfig().pricing

    const summary = this.getSummary(dataset)

    return computeAnalyticsOverview(
      dataset,
      periodDays,
      pricing,
      summary.day,
      summary.rows,
    )
  }

  private formatPage(rows: ReturnType<typeof buildUserEngagements>) {
    return rows.map((item): RawUserBaseRow & UserAnalyticsSummaryFields => ({
      ...item.user,
      lastActiveAt: item.lastActiveAt,
      segment: item.segment,
      totalActiveSeconds: item.totalActiveSeconds,
      totalReadingSeconds: item.totalReadingSeconds,
      booksCount: item.booksCount,
      wordsCount: item.wordsCount,
      pagesRead: item.pagesRead,
      activeDays: item.activeDates.size,
    }))
  }

  async listUsersWithAnalytics(adminUserId: number, opts: {
    page?: number
    limit?: number
    search?: string
    segment?: UserLifecycleSegment | 'all'
    sortBy?: AdminUserSortBy
    sortDir?: SortDirection
  }) {
    await adminService.assertAdmin(adminUserId)

    const page = Math.max(1, opts.page || 1)
    const limit = Math.max(1, Math.min(100, opts.limit || 20))
    const search = opts.search?.trim().toLowerCase()
    const segmentFilter = opts.segment && opts.segment !== 'all' ? opts.segment : null
    const sortBy: AdminUserSortBy = opts.sortBy ?? 'createdAt'
    const sortDir: SortDirection = opts.sortDir ?? 'desc'

    // A cold list ordered by a database field does not need every user's history.
    // If an overview is already cached, reuse that same version and its summaries.
    const warm = this.inFlightDataset || (this.cachedDataset && Date.now() - this.cachedDataset.loadedAt < DATASET_CACHE_TTL_MS)

    if (!warm && !search && !segmentFilter && (sortBy === 'createdAt' || sortBy === 'usedTokens')) {
      const [users, total] = await Promise.all([
        adminAnalyticsRepository.getAllUsersBase({ limit, offset: (page - 1) * limit, sortBy, sortDir }),
        adminAnalyticsRepository.countUsers(),
      ])
      const data = users.length ? this.formatPage(this.getSummary(await this.fetchDataset(users)).rows) : []

      return { data, total, page, limit }
    }

    const summary = this.getSummary(await this.loadDataset())
    const key = JSON.stringify([search, segmentFilter, sortBy, sortDir])

    if (summary.sorted?.key !== key) {
      const engagements = summary.rows
      const filtered = engagements.filter((item) => {
        if (segmentFilter && item.segment !== segmentFilter)
          return false

        if (search) {
          const usernameMatch = item.user.username.toLowerCase().includes(search)
          const emailMatch = (item.user.email ?? '').toLowerCase().includes(search)

          if (!usernameMatch && !emailMatch)
            return false
        }

        return true
      })

      const directionMultiplier = sortDir === 'asc' ? 1 : -1

      filtered.sort((a, b) => {
        let diff = 0

        switch (sortBy) {
          case 'lastActiveAt': {
            const msA = normalizeTimestamp(a.lastActiveAt)?.ms ?? 0
            const msB = normalizeTimestamp(b.lastActiveAt)?.ms ?? 0
            diff = msA - msB
            break
          }
          case 'activeSeconds':
            diff = a.totalActiveSeconds - b.totalActiveSeconds
            break
          case 'pagesRead':
            diff = a.pagesRead - b.pagesRead
            break
          case 'usedTokens':
            diff = a.user.usedTokens - b.user.usedTokens
            break
          case 'createdAt':
          default: {
            const msA = normalizeTimestamp(a.user.createdAt)?.ms ?? 0
            const msB = normalizeTimestamp(b.user.createdAt)?.ms ?? 0
            diff = msA - msB
            break
          }
        }

        return diff * directionMultiplier
      })

      summary.sorted = { key, rows: filtered }
    }

    const filtered = summary.sorted.rows
    const total = filtered.length
    const offset = (page - 1) * limit
    const pageRows = this.formatPage(filtered.slice(offset, offset + limit))

    return {
      data: pageRows,
      total,
      page,
      limit,
    }
  }

  async getUserDetailedAnalytics(adminUserId: number, targetUserId: number): Promise<AdminUserDetailedAnalytics> {
    await adminService.assertAdmin(adminUserId)

    const user = await userRepository.findById(targetUserId)

    if (!user)
      throw new AppError(404, ERROR_CODES.USER.NOT_FOUND, 'User not found')

    const todayDateStr = toUtcDateStr(new Date())!
    const since182Str = shiftDateStr(todayDateStr, -181)
    const since30Str = shiftDateStr(todayDateStr, -29)
    const since7Str = shiftDateStr(todayDateStr, -6)

    const [
      allDaily,
      tokenRows,
      recentBooksRaw,
      booksCount,
      dictAgg,
      progAgg,
      hlAgg,
      quizAgg,
      pluginsCount,
      pushCount,
      bookLangs,
      dictLangs,
      installedPlugins,
      eventSignalsRaw,
    ] = await Promise.all([
      adminAnalyticsRepository.getUserDailyActivity(targetUserId),
      adminAnalyticsRepository.getUserTokenUsage(targetUserId),
      adminAnalyticsRepository.getUserRecentBooks(targetUserId, 6),
      adminAnalyticsRepository.getUserBooksCount(targetUserId),
      adminAnalyticsRepository.getUserDictionaryAgg(targetUserId),
      adminAnalyticsRepository.getUserProgressAgg(targetUserId),
      adminAnalyticsRepository.getUserHighlightsAgg(targetUserId),
      adminAnalyticsRepository.getUserQuizAgg(targetUserId),
      adminAnalyticsRepository.getUserPluginsCount(targetUserId),
      adminAnalyticsRepository.getUserPushCount(targetUserId),
      adminAnalyticsRepository.getUserBookLanguages(targetUserId),
      adminAnalyticsRepository.getUserDictionaryLanguages(targetUserId),
      adminAnalyticsRepository.getUserInstalledPlugins(targetUserId),
      adminAnalyticsRepository.getUserProfileEventSignals(targetUserId),
    ])

    const recentBookIds = recentBooksRaw.map(book => book.bookId)
    const [bookWordCounts, bookHighlightCounts] = await Promise.all([
      adminAnalyticsRepository.getUserBookWordCounts(targetUserId, recentBookIds),
      adminAnalyticsRepository.getUserBookHighlightCounts(targetUserId, recentBookIds),
    ])

    const { readingSecondsByBook, pwaInstalled, hasCustomLlm } = extractUserEventSignals(eventSignalsRaw)

    const recentBooks = recentBooksRaw.map(book => ({
      ...book,
      isPublic: Boolean(book.isPublic),
      readingSeconds: readingSecondsByBook.get(book.bookId) ?? 0,
      wordsCount: bookWordCounts.get(book.bookId) ?? 0,
      highlightsCount: bookHighlightCounts.get(book.bookId) ?? 0,
    }))

    let pagesRead = 0
    let wordsAdded = 0
    let wordsReviewed = 0
    let totalActiveSeconds = 0
    let totalReadingSeconds = 0
    let totalSrsSeconds = 0
    let last7DaysSeconds = 0
    let last30DaysSeconds = 0
    let latestDailyDate: string | null = null
    const activeDates = new Set<string>()
    const heatmap: UserHeatmapDay[] = []

    function recordDay(row: typeof allDaily[number]) {
      pagesRead += row.pagesRead
      wordsAdded += row.wordsAdded
      wordsReviewed += row.wordsReviewed
      totalActiveSeconds += row.activeSeconds
      totalReadingSeconds += row.readingSeconds
      totalSrsSeconds += row.srsSeconds

      if (row.date >= since7Str && row.date <= todayDateStr)
        last7DaysSeconds += row.activeSeconds

      if (row.date >= since30Str && row.date <= todayDateStr)
        last30DaysSeconds += row.activeSeconds

      const actionsCount = row.pagesRead + row.wordsAdded + row.wordsReviewed
      const hasActivity = actionsCount > 0 || row.activeSeconds > 0

      if (hasActivity) {
        activeDates.add(row.date)

        if (!latestDailyDate || row.date > latestDailyDate)
          latestDailyDate = row.date
      }

      if (row.date >= since182Str) {
        heatmap.push({
          date: row.date,
          count: actionsCount + Math.floor(row.activeSeconds / 300),
          activeSeconds: row.activeSeconds,
          readingSeconds: row.readingSeconds,
          srsSeconds: row.srsSeconds,
          pagesRead: row.pagesRead,
          wordsAdded: row.wordsAdded,
          wordsReviewed: row.wordsReviewed,
        })
      }
    }

    for (const row of allDaily) {
      recordDay(row)
    }

    const pricing = getAiConfig().pricing
    let latestTokenDate: string | null = null
    const tokenRows7d: RawTokenUsageRow[] = []
    const tokenRows30d: RawTokenUsageRow[] = []

    function recordTokenUsage(row: typeof tokenRows[number]) {
      if (row.inputTokens > 0 || row.outputTokens > 0) {
        activeDates.add(row.date)

        if (!latestTokenDate || row.date > latestTokenDate)
          latestTokenDate = row.date
      }

      if (row.date >= since30Str && row.date <= todayDateStr)
        tokenRows30d.push(row)

      if (row.date >= since7Str && row.date <= todayDateStr)
        tokenRows7d.push(row)
    }

    for (const row of tokenRows) {
      recordTokenUsage(row)
    }

    const llmAll = buildLlmPeriodBreakdown(tokenRows, pricing)
    const llm30d = buildLlmPeriodBreakdown(tokenRows30d, pricing)
    const llm7d = buildLlmPeriodBreakdown(tokenRows7d, pricing)

    const addActivityDates = () => {
      const userLastActiveDate = toUtcDateStr(user.lastActiveAt)

      if (userLastActiveDate)
        activeDates.add(userLastActiveDate)

      const progDate = toUtcDateStr(progAgg?.lastUpdatedAt)

      if (progDate)
        activeDates.add(progDate)

      const dictDate = toUtcDateStr(dictAgg?.lastUpdatedAt)

      if (dictDate)
        activeDates.add(dictDate)
    }

    addActivityDates()

    const lastActiveAt = pickLatestTimestamp([
      user.lastActiveAt,
      latestDailyDate,
      latestTokenDate,
      progAgg?.lastUpdatedAt,
      dictAgg?.lastUpdatedAt,
      hlAgg?.lastCreatedAt,
      quizAgg?.lastUpdatedAt,
    ])

    const addedBook = booksCount > 0 || (progAgg?.progressCount ?? 0) > 0
    const readPagesFlag = pagesRead > 0 || (progAgg?.maxPage ?? 0) > 1 || totalReadingSeconds >= 30
    const usedAiOrDict = tokenRows.length > 0 || (dictAgg?.totalWords ?? 0) > 0 || wordsAdded > 0
    const trainedSrs = wordsReviewed > 0 || (dictAgg?.reviewedWords ?? 0) > 0 || totalSrsSeconds >= 30
    const retained = activeDates.size >= 2
    const hasActivationSignal = addedBook || readPagesFlag || usedAiOrDict || trainedSrs || totalActiveSeconds >= ACTIVATION_MIN_SECONDS

    const segment = classifyUserSegment({
      hasActivationSignal,
      lastActiveAt,
      todayDateStr,
    })

    const { currentStreak, longestStreak } = calculateStreaks(activeDates, todayDateStr)

    let activeDaysLast30 = 0

    for (const date of activeDates) {
      if (date >= since30Str && date <= todayDateStr)
        activeDaysLast30++
    }

    const funnelSteps: UserFunnelStepStatus[] = [
      { key: 'registered', label: 'Регистрация', completed: true },
      { key: 'added_book', label: 'Добавил книгу', completed: addedBook },
      { key: 'read_pages', label: 'Начал читать', completed: readPagesFlag },
      { key: 'used_ai_or_dict', label: 'AI или словарь', completed: usedAiOrDict },
      { key: 'trained_srs', label: 'Повторение (SRS)', completed: trainedSrs },
      { key: 'retained', label: 'Вернулся снова', completed: retained },
    ]

    const languages = buildUserLanguageStats(bookLangs, dictLangs)
    const avgActiveDaySeconds = activeDates.size > 0
      ? Math.round(totalActiveSeconds / activeDates.size)
      : 0

    return {
      userId: user.id,
      segment,
      lastActiveAt,
      activeDaysTotal: activeDates.size,
      activeDaysLast30,
      currentStreak,
      longestStreak,
      time: {
        totalActiveSeconds,
        totalReadingSeconds,
        totalSrsSeconds,
        last7DaysSeconds,
        last30DaysSeconds,
      },
      totals: {
        booksCount,
        pagesRead,
        totalWords: dictAgg?.totalWords ?? 0,
        learnedWords: dictAgg?.learnedWords ?? 0,
        wordsReviewed,
        highlightsCount: hlAgg?.count ?? 0,
        quizzesCompleted: quizAgg?.completedCount ?? 0,
        pluginsCount,
        pushEnabled: pushCount > 0,
      },
      funnelSteps,
      profile: {
        avgActiveDaySeconds,
        hasCustomLlm,
        pwaInstalled,
        languages,
        plugins: installedPlugins,
      },
      heatmap,
      recentBooks,
      llm: {
        totalCost: llmAll.totalCost,
        totalInputTokens: llmAll.totalInputTokens,
        totalOutputTokens: llmAll.totalOutputTokens,
        byAction: llmAll.byAction,
        byModel: llmAll.byModel,
        periods: {
          '7d': llm7d,
          '30d': llm30d,
          'all': llmAll,
        },
      },
    }
  }
}

export const adminAnalyticsService = new AdminAnalyticsService()
