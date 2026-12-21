import type { ImportDiagnostic } from '@injurka/insight-book-contracts'
import { expect, it } from 'vitest'
import { importProgress, timings } from './import-format'

const row: ImportDiagnostic = {
  id: 'test',
  kind: 'manga',
  stage: 'pages',
  format: 'cbz',
  storage: 's3',
  size: 1024,
  received: 1024,
  total: 185,
  saved: 72,
  started: 0,
  uploaded: 51900,
  updated: 195000,
  queuedAt: null,
  workerStarted: null,
  parseMs: 68,
  coverMs: 320,
  pagesMs: 142728,
  dbMs: null,
  writes: 73,
  writeErrors: 0,
  slowPage: 49,
  writeMeanMs: 4322,
  writeMaxMs: 37876,
  decodeMaxMs: 41,
  overlapsDump: false,
  error: null,
  errorStage: null,
  attempt: 1,
  bookId: null,
}

it('uses the current stage counter and never invents progress for unknown totals', () => {
  expect(importProgress({ ...row, stage: 'upload', received: 512 }).percent).toBe(50)
  expect(importProgress(row)).toEqual({ label: '72 / 185 стр.', percent: 38 })
  expect(importProgress({ ...row, total: 0 }).percent).toBeNull()
  expect(importProgress({ ...row, total: null }).percent).toBeNull()
  expect(importProgress({ ...row, saved: 999, total: 1000 }).percent).toBe(99)
  expect(importProgress({ ...row, stage: 'database' }).percent).toBeNull()
})

it('compares measured stages on one scale without double counting per-write metrics', () => {
  const values = timings(row)
  expect(values.map(value => value.ms)).toEqual([51900, 68, 320, 142728])
  expect(values[3].width).toBe(100)
  expect(values[0].width).toBeCloseTo(36.36, 1)
})
