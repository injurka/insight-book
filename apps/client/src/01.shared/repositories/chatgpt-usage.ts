import { ref } from 'vue'

export interface Counts {
  calls: number
  input: number
  output: number
  missing: number
  ms: number
}
interface Entry extends Counts {
  day: string
  model: string
  feature: string
}
export interface Generation {
  text: string
  input: number | null
  output: number | null
}

const version = ref(0)
function dayKey(date: Date, daysAgo = 0) {
  const d = new Date(date)
  d.setDate(d.getDate() - daysAgo)

  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

function empty(): Counts {
  return {
    calls: 0,
    input: 0,
    output: 0,
    missing: 0,
    ms: 0,
  }
}

function read(scope: string): Entry[] {
  try {
    const data = JSON.parse(localStorage.getItem(`chatgpt-usage-v1:${scope}`) || '[]')

    if (Array.isArray(data)) {
      return data.filter(r => typeof r?.day === 'string' && typeof r.model === 'string' && typeof r.feature === 'string'
        && [r.calls, r.input, r.output, r.missing, r.ms].every(n => Number.isSafeInteger(n) && n >= 0))
    }
  }
  catch {}

  return []
}

export function recordUsage(
  scope: string,
  model: string,
  feature: string,
  result: Generation,
  ms: number,
  now = new Date(),
) {
  const day = dayKey(now)
  const cutoff = dayKey(now, 29)
  const data = read(scope).filter(r => r.day >= cutoff)
  let entry = data.find(r => r.day === day && r.model === model && r.feature === feature)

  if (!entry) {
    entry = { day, model, feature, ...empty() }
    data.push(entry)
  }

  entry.calls++
  entry.ms += Math.round(ms)
  entry.input += result.input ?? 0
  entry.output += result.output ?? 0

  if (result.input == null || result.output == null)
    entry.missing++

  try {
    localStorage.setItem(`chatgpt-usage-v1:${scope}`, JSON.stringify(data))
    version.value++
  }
  catch { /* Storage failures must not retry a completed inference. */ }
}

function add(target: Counts, row: Entry) {
  target.calls += row.calls
  target.ms += row.ms
  target.input += row.input
  target.output += row.output
  target.missing += row.missing
}

export function usageSummary(
  scope: string | null,
  days: number,
  group: 'model' | 'feature',
  now = new Date(),
) {
  void version.value
  const total = empty()
  const groups = new Map<string, Counts>()
  const from = dayKey(now, days - 1)
  const until = dayKey(now)

  for (const row of scope ? read(scope) : []) {
    if (row.day < from || row.day > until)
      continue

    const key = row[group]
    const counts = groups.get(key) ?? empty()
    add(counts, row)
    groups.set(key, counts)
    add(total, row)
  }

  const rows = Array.from(groups, ([name, counts]) => ({ name, ...counts })).sort((a, b) => b.calls - a.calls)

  return { total, rows }
}
