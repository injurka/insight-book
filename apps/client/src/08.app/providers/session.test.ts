import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { deferred } from '~/01.shared/composables/__tests__/helpers'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { createSessionPlugins } from './session'

const manager = vi.hoisted(() => ({
  plugins: [{ id: 'existing' }],
  loadRemotePlugin: vi.fn(),
  unloadRemotePlugins: vi.fn(),
}))
vi.mock('../plugins/plugin-manager', () => ({ pluginManager: manager }))

const router = createRouter({ routes: [], history: createMemoryHistory() })
const record = { userId: 1, pluginId: 'learning', isEnabled: true, manifestUrl: '/learning.json' }
beforeEach(() => {
  vi.resetAllMocks()
  setAuthQueryScope('plugin-test')
})

it('shares activation and skips disabled and installed plugins', async () => {
  const getMyPlugins = vi.fn().mockResolvedValue([record, { ...record, isEnabled: false }, { ...record, pluginId: 'existing' }])
  const session = createSessionPlugins(router, { getMyPlugins })
  await Promise.all([session.activate(), session.activate()])
  expect(getMyPlugins).toHaveBeenCalledTimes(1)
  expect(manager.loadRemotePlugin).toHaveBeenCalledExactlyOnceWith(record.manifestUrl, router)
})

it('ignores a stale list and waits for unloading before activating the next session', async () => {
  const old = deferred<typeof record[]>()
  const unload = deferred<void>()
  manager.unloadRemotePlugins.mockReturnValueOnce(unload.promise)
  const getMyPlugins = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce([{ ...record, manifestUrl: '/next.json' }])
  const session = createSessionPlugins(router, { getMyPlugins })
  const previous = session.activate()
  session.reset()
  old.resolve([record])
  const current = session.activate()
  await flushPromises()
  expect(manager.loadRemotePlugin).not.toHaveBeenCalled()
  unload.resolve()
  await Promise.all([previous, current])
  expect(manager.unloadRemotePlugins).toHaveBeenCalledExactlyOnceWith(router)
  expect(manager.loadRemotePlugin).toHaveBeenCalledExactlyOnceWith('/next.json', router)
})

it('stops between plugins if identity changes during activation', async () => {
  const getMyPlugins = vi.fn().mockResolvedValue([record, { ...record, pluginId: 'other' }])
  manager.loadRemotePlugin.mockImplementationOnce(() => setAuthQueryScope('second'))
  await createSessionPlugins(router, { getMyPlugins }).activate()
  expect(manager.loadRemotePlugin).toHaveBeenCalledTimes(1)
})
