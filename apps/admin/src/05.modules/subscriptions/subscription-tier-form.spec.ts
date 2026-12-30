// @vitest-environment happy-dom
import { AdminSubscriptionTierSchema } from '@injurka/insight-book-contracts'
import { expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import SubscriptionTierForm from './subscription-tier-form.vue'

const update = vi.fn()
vi.mock('@iconify/vue', () => ({ Icon: () => null }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('~/00.plugins/di', () => ({ useRepos: () => ({ admin: { updateSubscriptionTier: update } }) }))
vi.mock('~/01.shared/composables/use-confirm', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }))

it.each([null, 0, 7])('preserves %s limits and distinguishes a cleared input from zero', async (limit) => {
  const tier = AdminSubscriptionTierSchema.parse({ id: 'test', dailyTokenLimit: limit, dailyBookLimit: limit })
  const host = document.createElement('div')
  const app = createApp(SubscriptionTierForm, { tier })
  app.mount(host)
  const submit = async () => {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await nextTick()
  }

  try {
    await submit()
    expect(update).toHaveBeenLastCalledWith(tier.id, expect.objectContaining({ dailyTokenLimit: limit, dailyBookLimit: limit }))
    const tokens = host.querySelector<HTMLInputElement>('[name="dailyTokenLimit"]')!
    const books = host.querySelector<HTMLInputElement>('[name="dailyBookLimit"]')!
    tokens.value = ''
    tokens.dispatchEvent(new Event('input'))
    books.value = '0'
    books.dispatchEvent(new Event('input'))
    await submit()
    expect(update).toHaveBeenLastCalledWith(tier.id, expect.objectContaining({ dailyTokenLimit: null, dailyBookLimit: 0 }))
    books.value = '-1'
    books.dispatchEvent(new Event('input'))
    await submit()
    expect(update).toHaveBeenCalledTimes(2)
  }
  finally {
    app.unmount()
    update.mockClear()
  }
})
