import type { LearningTask } from '@injurka/insight-book-plugin-api'
import { z } from 'zod'

export const categories = ['review', 'reading', 'vocabulary', 'grammar', 'speaking'] as const
const ratios = z.object({
  review: z.number().min(0).max(100).default(35),
  reading: z.number().min(0).max(100).default(30),
  vocabulary: z.number().min(0).max(100).default(15),
  grammar: z.number().min(0).max(100).default(10),
  speaking: z.number().min(0).max(100).default(10),
})
const preferences = z.object({
  language: z.string().default(''),
  minutes: z.number().min(5).max(60).default(15),
  bookId: z.number().default(0),
  showOnHome: z.boolean().default(true),
  weights: ratios.prefault({}),
  goal: z.enum(['daily', 'book', 'words', 'travel', 'speaking', 'level']).default('daily'),
  target: z.number().int().min(1).max(100000).default(100),
  topic: z.string().max(160).default(''),
  level: z.string().max(24).default(''),
  deadline: z.string().default(''),
  started: z.string().default(''),
})
const activity = z.object({
  title: z.string(),
  at: z.number(),
  total: z.number().positive(),
  items: z.array(z.string()),
  seconds: z.number().nonnegative(),
  mistakes: z.array(z.string()),
  skipped: z.boolean(),
})
const daySchema = z.object({
  light: z.boolean().optional(),
  at: z.number(),
  minutes: z.number(),
  ended: z.boolean(),
  tasks: z.record(z.string(), activity),
})
export const journalSchema = z.object({
  settings: preferences.prefault({}),
  changed: z.number().default(0),
  days: z.record(z.string(), daySchema).default({}),
})

export type TodayJournal = z.infer<typeof journalSchema>
export type Settings = TodayJournal['settings']
export type Day = z.infer<typeof daySchema>
export type Activity = z.infer<typeof activity>
export interface Candidate extends LearningTask {
  provider: string
}
export interface PlanItem extends Candidate {
  key: string
  completed: number
  skipped: boolean
}

export function localDate(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)

  return local.toISOString().slice(0, 10)
}

function mergeDay(local: Day, remote: Day): Day {
  const tasks = { ...local.tasks }

  for (const [key, incoming] of Object.entries(remote.tasks)) {
    const row = tasks[key]

    if (!row) {
      tasks[key] = incoming
      continue
    }

    tasks[key] = {
      ...row.at > incoming.at ? row : incoming,
      items: [...new Set([...row.items, ...incoming.items])],
      mistakes: [...new Set([...row.mistakes, ...incoming.mistakes])],
      seconds: Math.max(row.seconds, incoming.seconds),
    }
  }

  return { ...local.at > remote.at ? local : remote, tasks }
}

export function mergeToday(local: TodayJournal, remote: TodayJournal): TodayJournal {
  const days = { ...local.days }

  for (const [key, day] of Object.entries(remote.days))
    days[key] = days[key] ? mergeDay(days[key], day) : day

  return { ...local.changed > remote.changed ? local : remote, days }
}

export function recentDays(days: TodayJournal['days'], date: string, language: string) {
  return Object.entries(days).filter(([key]) => key.endsWith(`:${language}`) && key.slice(0, 10) <= date).sort(([a], [b]) => b.localeCompare(a))
}

export function summarize(day?: Day) {
  const tasks = Object.values(day?.tasks ?? {})
  const total = tasks.reduce((sum, item) => sum + item.total, 0)
  const completed = tasks.reduce((sum, item) => sum + Math.min(item.total, item.items.length), 0)

  return {
    completed,
    total,
    seconds: tasks.reduce((sum, item) => sum + item.seconds, 0),
    mistakes: tasks.flatMap(task => task.mistakes),
  }
}

export function estimateSeconds(days: Day[], key: string, fallback: number) {
  const tasks = days.flatMap(day => Object.entries(day.tasks).filter(([id]) => id.startsWith(key)).map(([, task]) => task))
  const measured = tasks.filter(task => task.seconds > 0 && task.items.length > 0)
  const count = measured.reduce((sum, task) => sum + task.items.length, 0)
  const seconds = measured.reduce((sum, task) => sum + task.seconds, 0)

  return count >= 2 ? Math.min(fallback * 3, Math.max(fallback / 3, seconds / count)) : fallback
}

export function quota(
  settings: Settings,
  days: Day[],
  date: string,
  remainingPages: number,
) {
  const deadline = Date.parse(settings.deadline)
  const left = Number.isFinite(deadline) ? Math.max(1, Math.round((deadline - Date.parse(date)) / 86400000) + 1) : 1
  const learned = new Set(days.flatMap(day => day.tasks['core:new']?.items ?? []))
  const remaining = settings.goal === 'book' ? remainingPages : Math.max(0, settings.target - learned.size)

  return Math.ceil(remaining / left)
}

function goalCategory(settings: Settings) {
  switch (settings.goal) {
    case 'book': return 'reading'
    case 'words': case 'level': return 'vocabulary'
    case 'travel': case 'speaking': return 'speaking'
  }
}

function lightSession(pool: Candidate[]) {
  // A low-energy session favours familiar material and has no more than two activities.
  const preferred = pool.filter(row => row.category === 'review' || row.category === 'reading')

  return preferred.length ? preferred.slice(0, 2) : [...pool].sort((a, b) => a.minutes - b.minutes).slice(0, 1)
}

function plannedCount(item: Candidate, assigned: number, saved?: Activity) {
  const count = Math.max(1, Math.round(item.total * assigned / item.minutes))
  const planned = saved?.total ?? count
  const completed = saved?.items ?? []
  const available = item.itemIds ? new Set([...completed, ...item.itemIds]).size : item.total

  return Math.max(completed.length, Math.min(available, planned))
}

export function buildPlan(
  candidates: Candidate[],
  settings: Settings,
  day: Day | undefined,
  previous: Day[],
  offline: boolean,
) {
  const minutes = day?.minutes ?? settings.minutes
  const target = goalCategory(settings)
  const eligible = candidates.filter(item => (!offline || item.offline) && item.total > 0 && item.minutes > 0 && settings.weights[item.category] > 0)
  const pool = day?.light ? lightSession(eligible) : eligible
  const scored = pool.map((item) => {
    const key = `${item.provider}:${item.id}`
    const skipped = previous.filter(day => day.tasks[key]?.skipped).length
    const overdue = item.category === 'review' && item.total > 15 ? 1.5 : 1
    const score = settings.weights[item.category] * (item.category === target ? 2 : 1) * overdue * (item.priority ?? 1) / (1 + skipped * 0.3)

    const step = item.total === 1 ? Math.ceil(item.minutes) : 1

    return {
      item,
      key,
      score,
      step,
      assigned: 0,
    }
  })
    .sort((a, b) => b.score - a.score)

  // Allocate whole minutes, redistributing unused time when a source runs out.
  let available = minutes

  while (available > 0) {
    const next = scored.filter(row => row.step <= available && row.assigned < Math.ceil(row.item.minutes))
      .sort((a, b) => b.score / (b.assigned + b.step) - a.score / (a.assigned + a.step))[0]

    if (!next)
      break

    available -= next.step
    next.assigned += next.step
  }

  return scored.flatMap<PlanItem>(({ item, key, assigned }) => {
    const saved = day?.tasks[key]

    if (assigned === 0 && !saved)
      return []

    return [{
      ...item,
      key,
      minutes: assigned,
      total: plannedCount(item, assigned, saved),
      completed: saved?.items.length ?? 0,
      skipped: saved?.skipped ?? false,
    }]
  })
}
