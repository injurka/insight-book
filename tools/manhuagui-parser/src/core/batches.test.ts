import { expect, it } from 'bun:test'
import { splitCbz } from './batches'

it('splits a resumed selection in order and keeps the remaining chapters', () => {
  const chapters = Array.from({ length: 22 }, (_, i) => i + 133)
  const batches = splitCbz(chapters, part => part.join('-'))
  expect(batches.map(batch => batch.chapters.length)).toEqual([10, 10, 2])
  expect(batches.flatMap(batch => batch.chapters)).toEqual(chapters)
  expect(batches[2].title).toBe('153-154')
})

it('creates no empty archive at a multiple of ten', () => {
  expect(splitCbz(Array.from({ length: 90 }), () => '')).toHaveLength(9)
  expect(splitCbz([], () => '')).toHaveLength(0)
})
