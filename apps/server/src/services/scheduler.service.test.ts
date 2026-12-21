import { expect, it } from 'bun:test'
import { isDumpDue, parseSqliteUtcTimestamp } from './scheduler.service'

it('parses SQLite datetime strings strictly as UTC', () => {
  expect(parseSqliteUtcTimestamp('2026-11-25 14:30:00')).toBe(Date.parse('2026-11-25T14:30:00Z'))
  expect(parseSqliteUtcTimestamp('2026-11-25T14:30:00.000Z')).toBe(Date.parse('2026-11-25T14:30:00.000Z'))
})

it('runs on the next calendar day even if yesterday’s cron started a few seconds late', () => {
  const now = new Date(
    2026,
    11,
    21,
    3,
  )
  expect(isDumpDue(new Date(
    2026,
    11,
    20,
    3,
    0,
    5,
  ).toISOString(), now)).toBe(true)
  expect(isDumpDue(new Date(
    2026,
    11,
    21,
    0,
  ).toISOString(), now)).toBe(false)
  expect(isDumpDue(undefined, now)).toBe(true)
})
