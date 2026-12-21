import { expect, it } from 'bun:test'
import { dumpPriority } from './dump-priority'

it('yields to imports and restores full throughput after they finish', async () => {
  let waited = 0
  const priority = dumpPriority(() => {}, async () => waited < 15000, async (ms) => {
    waited += ms
  })
  expect(await priority()).toBe(3)
  expect(waited).toBe(15000)
})

it('limits the backup to one transfer after the pause budget is exhausted', async () => {
  let waited = 0
  const priority = dumpPriority(() => {}, async () => true, async (ms) => {
    waited += ms
  })
  expect(await priority()).toBe(1)
  expect(waited).toBe(300_000)
})

it('continues a backup when the activity check is unavailable', async () => {
  const priority = dumpPriority(() => {}, async () => {
    throw new Error('unavailable')
  })
  expect(await priority()).toBe(3)
})
