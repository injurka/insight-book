import type { EventMetaRecord } from '@injurka/insight-book-contracts'
import { MAX_META_KEYS, MAX_META_STRING_LENGTH } from '@injurka/insight-book-contracts'

export {
  type EventMetaPrimitive,
  type EventMetaRecord,
  isAllowedProductEvent,
  MAX_EVENTS_PER_BATCH,
  MAX_META_KEYS,
  MAX_META_STRING_LENGTH,
  PRODUCT_EVENT_CATALOG,
  type ProductEventCategory,
  type ProductEventDefinition,
  type ProductEventName,
  USER_EVENTS_RETENTION_DAYS,
} from '@injurka/insight-book-contracts'

/** Fields that may contain arbitrary user-typed text or content — never persist raw values. */
const REDACTED_TEXT_KEYS = new Set(['word', 'query', 'sentence', 'text', 'prompt', 'message', 'email'])

/**
 * Sanitizes event metadata into a compact, flat JSON record without PII or unbounded strings.
 */
export function sanitizeEventMeta(raw: unknown): EventMetaRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return null

  const result: EventMetaRecord = {}
  let count = 0

  function addField(key: string, rawVal: unknown) {
    if (REDACTED_TEXT_KEYS.has(key)) {
      if (typeof rawVal === 'string' && rawVal.trim().length > 0) {
        result[`${key}_len`] = rawVal.trim().length
        count++
      }

      return
    }

    if (rawVal === null || typeof rawVal === 'boolean') {
      result[key] = rawVal
      count++
    }
    else if (typeof rawVal === 'number') {
      if (Number.isFinite(rawVal)) {
        result[key] = Math.round(rawVal * 100) / 100
        count++
      }
    }
    else if (typeof rawVal === 'string') {
      result[key] = rawVal.slice(0, MAX_META_STRING_LENGTH)
      count++
    }
  }

  for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_META_KEYS)
      break

    const key = rawKey.trim().slice(0, 40)

    if (!key || rawVal === undefined)
      continue

    addField(key, rawVal)
  }

  return count > 0 ? result : null
}

/**
 * Clamps client-provided event timestamps so clock skew cannot create future or ancient rows.
 */
export function normalizeEventTimestamp(rawTimestamp?: string | null, nowMs: number = Date.now()): string {
  const maxFutureMs = nowMs + 5 * 60 * 1000
  const minPastMs = nowMs - 7 * 24 * 60 * 60 * 1000

  if (rawTimestamp) {
    const parsedMs = Date.parse(rawTimestamp)

    if (!Number.isNaN(parsedMs)) {
      const clamped = Math.min(maxFutureMs, Math.max(minPastMs, parsedMs))

      return new Date(clamped).toISOString()
    }
  }

  return new Date(nowMs).toISOString()
}
