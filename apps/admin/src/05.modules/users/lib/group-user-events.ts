import type { ProductEventFeedItem } from '~/01.shared/types/models'
import { formatEventMetaTags, parseServerDate } from '~/03.domain/user'

const SESSION_GAP_MS = 30 * 60 * 1000

export interface EventBurstEntry {
  id: string
  lead: ProductEventFeedItem
  items: ProductEventFeedItem[]
  count: number
  firstIso: string
  lastIso: string
  tags: string[]
}

export interface EventVisitGroup {
  id: string
  startIso: string
  endIso: string
  durationSeconds: number
  totalEvents: number
  entries: EventBurstEntry[]
}

export interface EventDayGroup {
  dayKey: string
  label: string
  totalEvents: number
  visits: EventVisitGroup[]
}

function toLocalDayKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')

  return `${y}-${m}-${d}`
}

function formatDayLabel(dayKey: string, date: Date, now: Date): string {
  const todayKey = toLocalDayKey(now)

  if (dayKey === todayKey)
    return 'Сегодня'

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)

  if (dayKey === toLocalDayKey(yesterday))
    return 'Вчера'

  const sameYear = date.getFullYear() === now.getFullYear()

  return date.toLocaleDateString('ru-RU', sameYear
    ? { day: 'numeric', month: 'long' }
    : { day: 'numeric', month: 'long', year: 'numeric' })
}

function collapseVisitBursts(visitItems: ProductEventFeedItem[]): EventBurstEntry[] {
  const entries: EventBurstEntry[] = []

  for (const item of visitItems) {
    const tags = formatEventMetaTags(item.meta)
    const signature = `${item.event}|${tags.join('|')}`
    const prev = entries[entries.length - 1]
    const prevSignature = prev ? `${prev.lead.event}|${prev.tags.join('|')}` : null

    if (prev && prevSignature === signature) {
      prev.items.push(item)
      prev.count += 1
      prev.firstIso = item.createdAt
    }
    else {
      entries.push({
        id: `${item.id}`,
        lead: item,
        items: [item],
        count: 1,
        firstIso: item.createdAt,
        lastIso: item.createdAt,
        tags,
      })
    }
  }

  return entries
}

function splitDayIntoVisits(dayKey: string, dayItems: ProductEventFeedItem[]): EventVisitGroup[] {
  const rawVisits: ProductEventFeedItem[][] = []

  for (const item of dayItems) {
    const itemMs = parseServerDate(item.createdAt)?.getTime() ?? 0
    const currentVisit = rawVisits[rawVisits.length - 1]

    if (!currentVisit) {
      rawVisits.push([item])
      continue
    }

    const prevItem = currentVisit[currentVisit.length - 1]
    const prevMs = parseServerDate(prevItem.createdAt)?.getTime() ?? itemMs

    if (Math.abs(prevMs - itemMs) > SESSION_GAP_MS)
      rawVisits.push([item])
    else
      currentVisit.push(item)
  }

  return rawVisits.map((visitItems, index) => {
    const newest = visitItems[0]
    const oldest = visitItems[visitItems.length - 1]
    const startMs = parseServerDate(oldest.createdAt)?.getTime() ?? 0
    const endMs = parseServerDate(newest.createdAt)?.getTime() ?? startMs
    const durationSeconds = Math.max(0, Math.round((endMs - startMs) / 1000))

    return {
      id: `${dayKey}-v${index}`,
      startIso: oldest.createdAt,
      endIso: newest.createdAt,
      durationSeconds,
      totalEvents: visitItems.length,
      entries: collapseVisitBursts(visitItems),
    }
  })
}

export function groupUserEvents(items: ProductEventFeedItem[], now: Date = new Date()): EventDayGroup[] {
  if (items.length === 0)
    return []

  const dayBuckets = new Map<string, { date: Date, items: ProductEventFeedItem[] }>()

  for (const item of items) {
    const date = parseServerDate(item.createdAt) ?? now
    const dayKey = toLocalDayKey(date)
    const bucket = dayBuckets.get(dayKey)

    if (bucket)
      bucket.items.push(item)
    else
      dayBuckets.set(dayKey, { date, items: [item] })
  }

  return Array.from(dayBuckets.entries()).map(([dayKey, bucket]) => ({
    dayKey,
    label: formatDayLabel(dayKey, bucket.date, now),
    totalEvents: bucket.items.length,
    visits: splitDayIntoVisits(dayKey, bucket.items),
  }))
}

export function formatTimeShort(iso: string): string {
  const date = parseServerDate(iso)

  if (!date)
    return iso

  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}

export function formatTimeWithSeconds(iso: string): string {
  const date = parseServerDate(iso)

  if (!date)
    return iso

  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
