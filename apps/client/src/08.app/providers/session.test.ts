import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { deferred } from '~/01.shared/composables/__tests__/helpers'
import { AppRouteNames } from '~/01.shared/constants/routes'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { resolvePluginRoute } from '../router/plugin-routes'
import { createSessionPlugins } from './session'

const manager = vi.hoisted(() => ({
  plugins: [{ id: 'existing' }],
  loadRemotePlugin: vi.fn(),
  uninstallRemotePlugin: vi.fn(),
  unloadRemotePlugins: vi.fn(),
}))
vi.mock('../plugins/plugin-manager', () => ({ pluginManager: manager }))
const auth = vi.hoisted(() => ({ isAuthReady: true, activateSession: vi.fn() }))
vi.mock('~/03.domain/session', () => ({ useAuthStore: () => auth }))
vi.mock('../plugins/index', () => ({ setupPlugins: vi.fn() }))
vi.mock('~/03.domain/plugin/storage', () => ({ getCachedPlugin: async () => ({ manifestUrl: '/learning.json' }) }))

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
  expect(manager.loadRemotePlugin).toHaveBeenCalledExactlyOnceWith(record.manifestUrl, router, { expectedId: record.pluginId })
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
  expect(manager.unloadRemotePlugins).toHaveBeenNthCalledWith(1, router)
  expect(manager.loadRemotePlugin).toHaveBeenCalledExactlyOnceWith('/next.json', router, { expectedId: record.pluginId })
})

it('stops between plugins if identity changes during activation', async () => {
  const getMyPlugins = vi.fn().mockResolvedValue([record, { ...record, pluginId: 'other' }])
  manager.loadRemotePlugin.mockImplementationOnce(() => setAuthQueryScope('second'))
  await createSessionPlugins(router, { getMyPlugins }).activate()
  expect(manager.loadRemotePlugin).toHaveBeenCalledTimes(1)
})

it('drops previous remote registrations when the server refuses access to the list', async () => {
  const getMyPlugins = vi.fn().mockRejectedValue({ status: 403 })
  await createSessionPlugins(router, { getMyPlugins }).activate()
  expect(manager.unloadRemotePlugins).toHaveBeenCalledWith(router, new Map(), new Set())
  expect(manager.loadRemotePlugin).not.toHaveBeenCalled()
})

it('skips an installation disabled while another activation is still running', async () => {
  const getMyPlugins = async () => [record, { ...record, pluginId: 'later', manifestUrl: '/later.json' }]
  const session = createSessionPlugins(router, { getMyPlugins })
  manager.loadRemotePlugin.mockImplementationOnce(() => session.uninstall('later'))
  await session.activate()
  expect(manager.uninstallRemotePlugin).toHaveBeenCalledWith('later', router)
  expect(manager.loadRemotePlugin).toHaveBeenCalledExactlyOnceWith(record.manifestUrl, router, { expectedId: record.pluginId })
})

it.each([
  { state: 'absent', records: [] },
  { state: 'disabled', records: [{ ...record, isEnabled: false }] },
])('does not reactivate an $state plugin from an old manifest', async ({ records }) => {
  const session = createSessionPlugins(router, { getMyPlugins: async () => records })
  auth.activateSession.mockImplementation(session.activate)
  await expect(resolvePluginRoute(router, router.resolve('/plugin/learning'))).resolves.toEqual({ name: AppRouteNames.Home })
  expect(auth.activateSession).toHaveBeenCalledOnce()
  expect(manager.loadRemotePlugin).not.toHaveBeenCalled()
})

it('resolves a deep link with its query and hash after activating an enabled installation', async () => {
  const localRouter = createRouter({ routes: [], history: createMemoryHistory() })
  const session = createSessionPlugins(localRouter, { getMyPlugins: async () => [record] })
  auth.activateSession.mockImplementation(session.activate)
  manager.loadRemotePlugin.mockImplementationOnce(() => {
    localRouter.addRoute({ path: '/plugin/learning/practice', component: {} })
  })
  const path = '/plugin/learning/practice?chapter=2#task'
  await expect(resolvePluginRoute(localRouter, localRouter.resolve(path))).resolves.toBe(path)
  expect(manager.loadRemotePlugin).toHaveBeenCalledExactlyOnceWith(record.manifestUrl, localRouter, { expectedId: record.pluginId })
})
