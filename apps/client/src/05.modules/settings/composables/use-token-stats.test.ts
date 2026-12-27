import { expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { useTokenStats } from './use-token-stats'

const getTokens = vi.hoisted(() => vi.fn())
vi.mock('~/03.domain/repositories', () => ({ useRepos: () => ({ activity: { getTokens } }) }))

it('only applies the latest period, including the loading state', async () => {
  const all = Promise.withResolvers<unknown>()
  const today = Promise.withResolvers<unknown>()
  const week = Promise.withResolvers<unknown>()
  getTokens.mockReturnValueOnce(all.promise).mockReturnValueOnce(week.promise).mockReturnValueOnce(today.promise)
  let report!: ReturnType<typeof useTokenStats>
  const app = createApp({
    setup() {
      report = useTokenStats()

      return () => null
    },
  })
  app.mount(document.createElement('div'))

  try {
    report.selectedPeriod.value = 'week'
    await nextTick()
    report.selectedPeriod.value = 'today'
    await nextTick()
    week.resolve({ stats: [], totalCost: 7 })
    await nextTick()
    expect(report.isTokensLoading.value).toBe(true)
    today.resolve({ stats: [], totalCost: 1 })
    await nextTick()
    all.resolve({ stats: [], totalCost: 100 })
    await nextTick()
    expect(report.isTokensLoading.value).toBe(false)
    expect(report.totalCost.value).toBe(1)
  }
  finally {
    app.unmount()
  }
})
