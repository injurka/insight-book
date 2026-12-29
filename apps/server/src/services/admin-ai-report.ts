import type { AiReport } from '@injurka/insight-book-contracts'
import type { aiMetrics, tokenUsage } from '../db/schema'
import type { PricingEntry } from './user-engagement'
import { calculateLlmCost, shiftDateStr } from './user-engagement'

type Usage = typeof tokenUsage.$inferSelect & { username: string }
type Sample = typeof aiMetrics.$inferSelect
type Cost = AiReport['models'][number]

export function summarizeProviders(samples: Sample[]) {
  const rows = new Map<string, AiReport['performance'][number]>()

  for (const sample of samples) {
    if (!sample.calls)
      continue

    const { provider: name, kind, model } = sample
    const key = JSON.stringify([name, kind, model])
    const row = rows.get(key) ?? {
      name,
      kind,
      model,
      calls: 0,
      errors: 0,
      latencyMs: 0,
      lastOk: null,
      lastError: null,
    }
    row.calls += sample.calls
    row.errors += sample.errors
    row.latencyMs += sample.latencyMs

    if (sample.lastOk && sample.lastOk > (row.lastOk ?? ''))
      row.lastOk = sample.lastOk

    if (sample.lastError && sample.lastError > (row.lastError ?? ''))
      row.lastError = sample.lastError

    rows.set(key, row)
  }

  return [...rows.values()].sort((a, b) => b.calls - a.calls)
}

export function computeAiReport(
  today: string,
  days: number,
  usage: Usage[],
  samples: Sample[],
  pricing: Record<string, PricingEntry>,
  activity: Set<string>[],
): AiReport {
  const since = shiftDateStr(today, 1 - days)
  const month = today.slice(0, 7)
  const [year, m] = month.split('-').map(Number)
  const monthDays = new Date(Date.UTC(year, m, 0)).getUTCDate()
  const dates = new Map(Array.from({ length: days }, (_, i) => {
    const date = shiftDateStr(since, i)

    return [date, { date, cost: 0, active: 0, errors: 0 }]
  }))
  const models = new Map<string, Cost>()
  const providers = new Map<string, Cost>()
  const actions = new Map<string, Cost>()
  const users = new Map<string, Cost>()
  const unpriced = new Set<string>()
  const estimates = new Map<string, { sum: number, count: number }>()
  let cost = 0
  let monthCost = 0
  let activeUsers = 0

  function countActiveUsers() {
    for (const daysActive of activity) {
      let active = false

      for (const date of daysActive) {
        const point = dates.get(date)

        if (point) {
          point.active++
          active = true
        }
      }

      if (active)
        activeUsers++
    }
  }

  countActiveUsers()

  function recordUsage(row: Usage) {
    if (row.date > today)
      return

    const rate = Object.hasOwn(pricing, row.model) ? pricing[row.model] : undefined
    const priced = rate && Number.isFinite(rate.input) && Number.isFinite(rate.output)

    if (!priced)
      unpriced.add(row.model)

    const amount = priced ? calculateLlmCost([row], pricing) : 0

    if (row.date.startsWith(month))
      monthCost += amount

    const point = dates.get(row.date)

    if (!point)
      return

    cost += amount
    point.cost += amount
    function add(map: Map<string, Cost>, key: string, userId?: number) {
      const current = map.get(key) ?? { key, cost: 0, tokens: 0, userId }
      current.cost += amount
      current.tokens += row.inputTokens + row.outputTokens
      map.set(key, current)
    }
    add(models, row.model)
    add(providers, row.provider ?? 'unknown')
    add(actions, row.action)
    add(users, row.username, row.userId)

    if (priced && row.calls && row.action !== 'analyze_batch') {
      const avg = estimates.get(row.action) ?? { sum: 0, count: 0 }
      avg.sum += amount
      avg.count += row.calls
      estimates.set(row.action, avg)
    }
  }

  for (const row of usage) {
    recordUsage(row)
  }

  const cache = new Map<string, AiReport['cache'][number]>()

  function estimateCacheSavings() {
    for (const sample of samples) {
      const point = dates.get(sample.date)

      if (!point)
        continue

      point.errors += sample.errors

      if (!sample.hits && !sample.misses)
        continue

      const action = sample.kind
      const row = cache.get(action) ?? { action, hits: 0, misses: 0, saved: null }
      row.hits += sample.hits
      row.misses += sample.misses
      const avg = estimates.get(action)

      if (avg)
        row.saved = row.hits * avg.sum / avg.count

      cache.set(action, row)
    }
  }

  estimateCacheSavings()

  const sorted = (map: Map<string, Cost>) => [...map.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens)

  return {
    since,
    today,
    days,
    measuredSince: samples.map(s => s.date).sort()[0] ?? null,
    trend: [...dates.values()],
    activeUsers,
    cost,
    monthCost,
    forecast: monthCost * monthDays / Number(today.slice(-2)),
    unpriced: [...unpriced],
    models: sorted(models),
    providers: sorted(providers),
    actions: sorted(actions),
    users: sorted(users).slice(0, 20),
    performance: summarizeProviders(samples),
    cache: [...cache.values()],
  }
}
