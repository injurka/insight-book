import { expect, it } from 'bun:test'
import { uploadPages } from './page-uploads'

it('keeps eight slots busy past a slow first page and resumes gaps in order', async () => {
  const gate = Promise.withResolvers<void>()
  let active = 0
  let peak = 0
  let snapshot: { pageNum: number }[] = []
  const result = await uploadPages(
    400,
    [],
    async (pageNum) => {
      peak = Math.max(peak, ++active)
      await Promise.resolve()

      if (pageNum === 1)
        await gate.promise

      if (pageNum === 400)
        gate.resolve()

      active--

      return { pageNum }
    },
    () => {},
    async (pages) => {
      if (pages.length === 392)
        snapshot = pages
    },
  )
  expect(peak).toBe(8)
  expect(snapshot[0].pageNum).toBe(2)
  const sent: number[] = []
  const resumed = await uploadPages(
    400,
    snapshot,
    async (pageNum) => {
      sent.push(pageNum)

      return { pageNum }
    },
    () => {},
    async () => {},
  )
  expect(sent).toEqual([1, 394, 395, 396, 397, 398, 399, 400])
  expect(resumed).toEqual(result)
  expect(result.map(page => page.pageNum)).toEqual(Array.from({ length: 400 }, (_, i) => i + 1))
})

it('stops issuing work and drains in-flight writes before rejecting', async () => {
  let finished = 0
  let saved = 0
  await expect(uploadPages(
    100,
    [],
    async (pageNum) => {
      if (pageNum === 1)
        throw new Error('failed put')

      await Bun.sleep(5)
      finished++

      return { pageNum }
    },
    () => {},
    async (pages) => { saved = pages.length },
  )).rejects.toThrow('failed put')
  expect(finished).toBe(7)
  expect(saved).toBe(7)
})
