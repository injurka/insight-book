import type { Candidate, Day } from './plan'
import { describe, expect, it } from 'bun:test'
import { buildPlan, estimateSeconds, journalSchema, localDate, mergeToday, quota, recentDays, summarize } from './plan'

const cards: Candidate = {
  id: 'new',
  provider: 'core',
  category: 'vocabulary',
  title: 'Words',
  offline: true,
  minutes: 20,
  total: 40,
}
const reading: Candidate = {
  ...cards,
  id: 'read-17',
  category: 'reading',
  minutes: 2,
  total: 1,
}
const dialogue: Candidate = {
  ...cards,
  id: 'dialogue',
  provider: 'conversation',
  category: 'speaking',
  offline: false,
}
const settings = journalSchema.parse({ settings: { minutes: 5 } }).settings

function day(at: number, items: string[], skipped = false): Day {
  return {
    at,
    ended: false,
    minutes: 5,
    tasks: {
      'core:new': {
        at,
        items,
        skipped,
        seconds: 40,
        total: 3,
        title: 'Words',
        mistakes: [],
      },
    },
  }
}

describe('Today', () => {
  it('redistributes free minutes, respects zero weights and excludes online tasks offline', () => {
    const pool = [cards, reading, dialogue]
    const plan = buildPlan(
      pool,
      settings,
      undefined,
      [],
      true,
    )
    expect(plan.map(row => [row.key, row.minutes, row.total])).toEqual([['core:read-17', 2, 1], ['core:new', 3, 6]])
    const custom = { ...settings, weights: { ...settings.weights, reading: 0 } }
    expect(buildPlan(
      pool,
      custom,
      undefined,
      [],
      false,
    ).map(row => row.provider)).toEqual(['core', 'conversation'])
    expect(buildPlan(
      [],
      settings,
      undefined,
      [],
      false,
    )).toEqual([])
  })

  it('reduces a light session to review and reading even when more sources are available', () => {
    const light = { ...day(1, []), light: true }
    const review = { ...cards, id: 'review', category: 'review' as const }
    expect(buildPlan(
      [reading, review, cards, dialogue],
      settings,
      light,
      [],
      false,
    ).map(row => row.id)).toEqual(['review', 'read-17'])
  })

  it('prioritizes the goal and retains the actual saved session after a reload', () => {
    const plan = buildPlan(
      [cards, dialogue],
      { ...settings, goal: 'speaking' },
      day(1, ['a'], true),
      [],
      false,
    )
    expect(plan[0].id).toBe('dialogue')
    expect(plan[1]).toMatchObject({ skipped: true, completed: 1, total: 3 })
    expect(estimateSeconds([day(1, ['a', 'b'])], 'core:new', 30)).toBe(20)
  })

  it('merges offline progress by identity, keeping newer preferences and skip decisions', () => {
    const key = '2026-03-20:en'
    const a = journalSchema.parse({ changed: 1, days: { [key]: day(1, ['a', 'b'], true) } })
    const b = journalSchema.parse({ changed: 2, settings: { minutes: 60 }, days: { [key]: day(2, ['a', 'c']) } })
    const result = mergeToday(a, b)
    expect(result.settings.minutes).toBe(60)
    expect(result.days[key].tasks['core:new'].skipped).toBe(false)
    expect(summarize(result.days[key])).toMatchObject({ completed: 3, seconds: 40 })
    expect(mergeToday(result, b)).toEqual(result)
    expect(recentDays(result.days, '2026-03-20', 'zh')).toHaveLength(0)
  })

  it('uses local dates and inclusive deadlines without counting the same card twice', () => {
    const date = localDate(new Date(
      2026,
      2,
      20,
      0,
      1,
    ))
    expect(date).toBe('2026-03-20')
    const goal = { ...settings, deadline: '2026-03-21', target: 10 }
    expect(quota(
      { ...goal, goal: 'book' },
      [],
      date,
      5,
    )).toBe(3)
    expect(quota(
      { ...goal, goal: 'words' },
      [day(1, ['a', 'b']), day(2, ['b'])],
      date,
      0,
    )).toBe(4)
  })
})
