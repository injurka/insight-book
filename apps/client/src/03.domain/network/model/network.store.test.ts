import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { deferred } from '~/01.shared/composables/__tests__/helpers'
import { isForcedOffline } from '~/01.shared/lib/network-state'
import { useNetworkStore } from './network.store'

const flush = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock('~/00.infrastructure/outbox/outbox.service', () => ({ outboxService: { flush } }))

it('disposes repeated subscriptions and a pending reconnect without leaking manual offline state', async () => {
  setActivePinia(createPinia())
  const network = useNetworkStore()
  const request = deferred<void>()
  const restore = vi.fn(() => request.promise)
  const first = network.initListeners(restore)
  const last = network.initListeners(restore)
  first()
  window.dispatchEvent(new Event('online'))
  expect(restore).toHaveBeenCalledTimes(1)
  network.enterOfflineMode()
  expect(isForcedOffline()).toBe(true)
  last()
  expect(isForcedOffline()).toBe(false)
  network.isForcedOffline = false
  request.resolve()
  await flushPromises()
  expect(flush).not.toHaveBeenCalled()
  window.dispatchEvent(new Event('online'))
  expect(restore).toHaveBeenCalledTimes(1)
})
