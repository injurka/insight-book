import { expect, it } from 'bun:test'
import { parseSqliteUtcTimestamp } from './scheduler.service'

it('parses SQLite datetime strings strictly as UTC', () => {
  expect(parseSqliteUtcTimestamp('2026-11-25 14:30:00')).toBe(Date.parse('2026-11-25T14:30:00Z'))
  expect(parseSqliteUtcTimestamp('2026-11-25T14:30:00.000Z')).toBe(Date.parse('2026-11-25T14:30:00.000Z'))
})
