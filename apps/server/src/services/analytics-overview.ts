import type { AdminAnalyticsOverview, AnalyticsDailyPoint, AnalyticsSegmentsSummary, FeatureAdoptionItem, FunnelStepMetric, TopEngagedUser } from '../types/admin-analytics'
import type { AnalyticsRawDataset, PricingEntry } from './user-engagement'
import { buildUserEngagements, calculateLlmCost, shiftDateStr, toUtcDateStr } from './user-engagement'

function roundPercent(part: number, total: number): number {
  if (total <= 0)
    return 0

  return Math.round((part / total) * 100)
}

export function computeAnalyticsOverview(
  dataset: AnalyticsRawDataset,
  periodDays: number,
  pricing: Record<string, PricingEntry>,
  todayDateStr: string = toUtcDateStr(new Date())!,
  engagements = buildUserEngagements(dataset, todayDateStr),
): AdminAnalyticsOverview {
  const totalUsers = engagements.length

  const startDateStr = shiftDateStr(todayDateStr, -(periodDays - 1))
  const weekStartStr = shiftDateStr(todayDateStr, -6)
  const monthStartStr = shiftDateStr(todayDateStr, -29)

  // DAU / WAU / MAU & lifecycle segments
  let dau = 0
  let wau = 0
  let mau = 0
  const segments: AnalyticsSegmentsSummary = {
    active: 0,
    cooling: 0,
    inactive: 0,
    neverActivated: 0,
  }

  function recordActivity(item: typeof engagements[number]) {
    let isDau = false
    let isWau = false
    let isMau = false

    for (const date of item.activeDates) {
      if (date === todayDateStr)
        isDau = true

      if (date >= weekStartStr && date <= todayDateStr)
        isWau = true

      if (date >= monthStartStr && date <= todayDateStr)
        isMau = true
    }

    if (isDau)
      dau++

    if (isWau)
      wau++

    if (isMau)
      mau++
  }

  for (const item of engagements) {
    if (item.segment === 'active')
      segments.active++
    else if (item.segment === 'cooling')
      segments.cooling++
    else if (item.segment === 'inactive')
      segments.inactive++
    else
      segments.neverActivated++

    recordActivity(item)
  }

  // Aggregate milestones have no order timestamps. Each stage requires all previous milestones.
  let cohort = engagements
  function reached(key: keyof typeof engagements[number]['funnel']) {
    cohort = cohort.filter(item => item.funnel[key])

    return cohort.length
  }

  const rawSteps: Array<{ key: FunnelStepMetric['key'], label: string, description: string, count: number }> = [
    {
      key: 'registered',
      label: 'Регистрация',
      description: 'Создали аккаунт в InsightBook',
      count: totalUsers,
    },
    {
      key: 'added_book',
      label: 'Добавили книгу',
      description: 'Загрузили свою или открыли книгу из каталога',
      count: reached('addedBook'),
    },
    {
      key: 'read_pages',
      label: 'Начали читать',
      description: 'Прочитали хотя бы 1 страницу или провели в читалке ≥30 сек.',
      count: reached('readPages'),
    },
    {
      key: 'used_ai_or_dict',
      label: 'AI или словарь',
      description: 'Делали AI-разбор текста или сохраняли слова в словарь',
      count: reached('usedAiOrDict'),
    },
    {
      key: 'trained_srs',
      label: 'Повторение (SRS)',
      description: 'Прошли хотя бы одно повторение слов',
      count: reached('trainedSrs'),
    },
    {
      key: 'retained',
      label: 'Вернулись снова',
      description: 'Проявляли активность минимум в 2 разные даты',
      count: reached('retained'),
    },
  ]

  const funnel: FunnelStepMetric[] = rawSteps.map((step, index) => {
    const prevCount = index === 0 ? totalUsers : rawSteps[index - 1].count

    return {
      ...step,
      percentOfTotal: roundPercent(step.count, totalUsers),
      conversionFromPrev: index === 0 ? (totalUsers > 0 ? 100 : 0) : roundPercent(step.count, prevCount),
    }
  })

  // Daily trend for the selected period (zero-filled for every date)
  const trendMap = new Map<string, {
    activeUserIds: Set<number>
    newUsers: number
    activeSeconds: number
    readingSeconds: number
    srsSeconds: number
    pagesRead: number
    wordsAdded: number
    wordsReviewed: number
  }>()

  for (let i = 0; i < periodDays; i++) {
    const date = shiftDateStr(startDateStr, i)
    trendMap.set(date, {
      activeUserIds: new Set<number>(),
      newUsers: 0,
      activeSeconds: 0,
      readingSeconds: 0,
      srsSeconds: 0,
      pagesRead: 0,
      wordsAdded: 0,
      wordsReviewed: 0,
    })
  }

  for (const user of dataset.users) {
    const regDate = toUtcDateStr(user.createdAt)
    const bucket = regDate ? trendMap.get(regDate) : undefined

    if (bucket)
      bucket.newUsers++
  }

  let totalActiveSecondsPeriod = 0
  let totalReadingSecondsPeriod = 0
  let totalPagesReadPeriod = 0
  let totalWordsAddedPeriod = 0
  let totalWordsReviewedPeriod = 0

  const periodStatsByUser = new Map<number, {
    activeSeconds: number
    readingSeconds: number
    srsSeconds: number
    pagesRead: number
    wordsAdded: number
    wordsReviewed: number
    llmCost: number
  }>()

  const ensurePeriodUser = (userId: number) => {
    let entry = periodStatsByUser.get(userId)

    if (!entry) {
      entry = {
        activeSeconds: 0,
        readingSeconds: 0,
        srsSeconds: 0,
        pagesRead: 0,
        wordsAdded: 0,
        wordsReviewed: 0,
        llmCost: 0,
      }
      periodStatsByUser.set(userId, entry)
    }

    return entry
  }

  function aggregateDailyActivity() {
    for (const row of dataset.dailyActivity) {
      const bucket = trendMap.get(row.date)

      if (!bucket)
        continue

      const hasActivity = row.activeSeconds > 0 || row.pagesRead > 0 || row.wordsAdded > 0 || row.wordsReviewed > 0

      if (hasActivity)
        bucket.activeUserIds.add(row.userId)

      bucket.activeSeconds += row.activeSeconds
      bucket.readingSeconds += row.readingSeconds
      bucket.srsSeconds += row.srsSeconds
      bucket.pagesRead += row.pagesRead
      bucket.wordsAdded += row.wordsAdded
      bucket.wordsReviewed += row.wordsReviewed

      totalActiveSecondsPeriod += row.activeSeconds
      totalReadingSecondsPeriod += row.readingSeconds
      totalPagesReadPeriod += row.pagesRead
      totalWordsAddedPeriod += row.wordsAdded
      totalWordsReviewedPeriod += row.wordsReviewed

      const u = ensurePeriodUser(row.userId)
      u.activeSeconds += row.activeSeconds
      u.readingSeconds += row.readingSeconds
      u.srsSeconds += row.srsSeconds
      u.pagesRead += row.pagesRead
      u.wordsAdded += row.wordsAdded
      u.wordsReviewed += row.wordsReviewed
    }
  }

  aggregateDailyActivity()

  let totalLlmCostPeriod = 0

  function aggregateTokenUsage() {
    for (const row of dataset.tokenUsage) {
      const bucket = trendMap.get(row.date)

      if (!bucket)
        continue

      if (row.inputTokens > 0 || row.outputTokens > 0)
        bucket.activeUserIds.add(row.userId)

      const cost = calculateLlmCost([row], pricing)
      totalLlmCostPeriod += cost
      ensurePeriodUser(row.userId).llmCost += cost
    }
  }

  aggregateTokenUsage()

  // Also include users whose lastActiveAt falls into a trend day even if dailyActivity has 0 actions
  function includeLastActiveDates() {
    for (const item of engagements) {
      const lastDate = toUtcDateStr(item.user.lastActiveAt)
      const bucket = lastDate ? trendMap.get(lastDate) : undefined

      if (bucket)
        bucket.activeUserIds.add(item.user.id)
    }
  }

  includeLastActiveDates()

  const dailyTrend: AnalyticsDailyPoint[] = Array.from(trendMap.entries()).map(([date, b]) => ({
    date,
    activeUsers: b.activeUserIds.size,
    newUsers: b.newUsers,
    activeSeconds: b.activeSeconds,
    readingSeconds: b.readingSeconds,
    srsSeconds: b.srsSeconds,
    pagesRead: b.pagesRead,
    wordsAdded: b.wordsAdded,
    wordsReviewed: b.wordsReviewed,
  }))

  let totalActiveUserDays = 0

  for (const day of dailyTrend)
    totalActiveUserDays += day.activeUsers

  const avgDailyActiveSecondsPerActiveUser = totalActiveUserDays > 0
    ? Math.round(totalActiveSecondsPeriod / totalActiveUserDays)
    : 0

  // Feature adoption across all users
  const featureAdoptionSeed: Array<{ key: FeatureAdoptionItem['key'], label: string, usersCount: number }> = [
    { key: 'reader', label: 'Читалка', usersCount: engagements.filter(e => e.funnel.readPages).length },
    { key: 'ai', label: 'AI-анализ', usersCount: engagements.filter(e => e.usedAi).length },
    { key: 'dictionary', label: 'Словарь', usersCount: engagements.filter(e => e.wordsCount > 0 || e.wordsAdded > 0).length },
    { key: 'srs', label: 'Тренировки SRS', usersCount: engagements.filter(e => e.funnel.trainedSrs).length },
    { key: 'highlights', label: 'Заметки и хайлайты', usersCount: engagements.filter(e => e.highlightsCount > 0).length },
    { key: 'quizzes', label: 'Квизы', usersCount: engagements.filter(e => e.quizzesCompleted > 0).length },
    { key: 'plugins', label: 'Плагины', usersCount: engagements.filter(e => e.pluginsCount > 0).length },
    { key: 'push', label: 'Push-уведомления', usersCount: engagements.filter(e => e.pushEnabled).length },
  ]

  const featureAdoption: FeatureAdoptionItem[] = featureAdoptionSeed.map(item => ({
    ...item,
    percentOfTotal: roundPercent(item.usersCount, totalUsers),
  }))

  // Top engaged users in selected period (fallback to all-time activity score for ties)
  const topUsers: TopEngagedUser[] = engagements
    .map((item) => {
      const p = periodStatsByUser.get(item.user.id)

      return {
        id: item.user.id,
        username: item.user.username,
        avatarUrl: item.user.avatarUrl,
        subscriptionTier: item.user.subscriptionTier,
        segment: item.segment,
        lastActiveAt: item.lastActiveAt,
        activeSeconds: p?.activeSeconds ?? 0,
        readingSeconds: p?.readingSeconds ?? 0,
        srsSeconds: p?.srsSeconds ?? 0,
        pagesRead: p?.pagesRead ?? 0,
        wordsAdded: p?.wordsAdded ?? 0,
        wordsReviewed: p?.wordsReviewed ?? 0,
        booksCount: item.booksCount,
        llmCost: Number((p?.llmCost ?? 0).toFixed(4)),
      }
    })
    .sort((a, b) => {
      const scoreA = a.activeSeconds + (a.pagesRead * 45) + (a.wordsAdded * 15) + (a.wordsReviewed * 10)
      const scoreB = b.activeSeconds + (b.pagesRead * 45) + (b.wordsAdded * 15) + (b.wordsReviewed * 10)

      if (scoreB !== scoreA)
        return scoreB - scoreA

      return (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? '')
    })
    .slice(0, 10)

  return {
    periodDays,
    summary: {
      totalUsers,
      dau,
      wau,
      mau,
      activeSharePercent: roundPercent(wau, totalUsers),
      totalActiveSecondsPeriod,
      totalReadingSecondsPeriod,
      avgDailyActiveSecondsPerActiveUser,
      totalPagesReadPeriod,
      totalWordsAddedPeriod,
      totalWordsReviewedPeriod,
      totalLlmCostPeriod: Number(totalLlmCostPeriod.toFixed(4)),
    },
    segments,
    funnel,
    dailyTrend,
    featureAdoption,
    topUsers,
  }
}
