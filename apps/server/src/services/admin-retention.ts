import type { RetentionReport } from '@injurka/insight-book-contracts'
import { shiftDateStr } from './user-engagement'

const dayMs = 86400000
const milestones = ['book_opened', 'word_saved_to_dict', 'srs_training_finished']
const features = [
  ['srs_training_started', 'SRS'],
  ['word_saved_to_dict', 'Словарь'],
  ['ai_word_lookup', 'AI-разбор слова'],
  ['tts_played', 'Озвучка'],
] as const

export function computeRetention(
  registrations: { id: number, createdAt: string }[],
  events: { userId: number, event: string, createdAt: string }[],
  since: string,
  today: string,
): RetentionReport {
  const until = shiftDateStr(today, -1)
  const cohort = new Map(registrations.filter(u => u.createdAt.slice(0, 10) >= since && u.createdAt.slice(0, 10) < today).map((u) => {
    const date = u.createdAt.slice(0, 10)
    const week = shiftDateStr(date, -((new Date(date).getUTCDay() + 6) % 7))

    return [u.id, {
      week,
      start: Date.parse(u.createdAt),
      age: (Date.parse(today) - Date.parse(date)) / dayMs,
      active: new Set<number>(),
      features: new Set<string>(),
      first: new Map<string, number>(),
      step: 0,
    }]
  }))

  for (const entry of events) {
    const reader = cohort.get(entry.userId)

    if (!reader)
      continue

    const timestamp = Date.parse(entry.createdAt)
    const elapsed = timestamp - reader.start
    const day = Math.floor(timestamp / dayMs) - Math.floor(reader.start / dayMs)

    if (!Number.isFinite(elapsed) || elapsed < 0 || day >= reader.age)
      continue

    reader.active.add(day)

    if (day === 0)
      reader.features.add(entry.event)

    if (milestones.includes(entry.event) && !reader.first.has(entry.event))
      reader.first.set(entry.event, elapsed / 60000)

    if (entry.event === milestones[reader.step] && day < 7)
      reader.step++
  }

  const readers = [...cohort.values()]
  function row(label: string, group: typeof readers) {
    return {
      label,
      size: group.length,
      days: [1, 7, 30].map((day) => {
        const eligible = group.filter(r => r.age > day)

        return { day, eligible: eligible.length, returned: eligible.filter(r => r.active.has(day)).length }
      }),
    }
  }
  const mature = readers.filter(r => r.age >= 7)

  return {
    since,
    until,
    overall: row('Все регистрации', readers),
    weeks: [...new Set(readers.map(r => r.week))].sort().reverse().map(week => row(week, readers.filter(r => r.week === week))),
    features: features.flatMap(([event, label]) => [true, false].map(flag => row(flag ? label : `Без функции «${label}»`, readers.filter(r => r.features.has(event) === flag)))),
    activation: ['Открыли книгу', 'Сохранили слово'].map((label, i) => {
      const times = readers.flatMap(r => r.first.get(milestones[i]) ?? []).sort((a, b) => a - b)
      const mid = Math.floor(times.length / 2)

      return { label, count: times.length, medianMinutes: times.length ? (times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2 : null }
    }),
    losses: ['Регистрация → открытие книги', 'Книга → сохранение слова', 'Слово → завершение SRS'].map((label, i) => ({
      label,
      entered: mature.filter(r => r.step >= i).length,
      lost: mature.filter(r => r.step === i).length,
    })),
  }
}
