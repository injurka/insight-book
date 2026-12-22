import { expect, it } from 'vitest'
import { recordUsage, usageSummary } from './chatgpt-usage'

it('keeps daily totals scoped by user across month and year boundaries', () => {
  localStorage.clear()
  const now = new Date(
    2027,
    0,
    3,
    10,
  )
  const result = { text: 'private', input: 5, output: 10 }

  for (const days of [30, 29, 7, 6, 1, 0]) {
    const date = new Date(now)
    date.setDate(now.getDate() - days)
    recordUsage(
      'u1',
      'sol',
      'ocr',
      result,
      25,
      date,
    )
  }

  recordUsage(
    'u2',
    'sol',
    'ocr',
    result,
    100,
    now,
  )
  expect(usageSummary(
    'u1',
    1,
    'feature',
    now,
  ).total.calls).toBe(1)
  expect(usageSummary(
    'u1',
    7,
    'feature',
    now,
  ).total.calls).toBe(3)
  expect(usageSummary(
    'u1',
    30,
    'model',
    now,
  ).total).toMatchObject({ calls: 5, input: 25, output: 50, ms: 125 })
  expect(usageSummary(
    null,
    30,
    'feature',
    now,
  ).rows).toEqual([])
})
