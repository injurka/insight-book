import { PiniaColada } from '@pinia/colada'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { deferred } from '~/01.shared/composables/__tests__/helpers'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { PLUGIN_HOST, pluginRegistry } from '~/03.domain/plugin'
import { usePluginsStore } from './plugins.store'

const mocks = vi.hoisted(() => ({
  plugin: {
    getMyPlugins: vi.fn(),
    installPlugin: vi.fn(),
    updatePlugin: vi.fn(),
    uninstallPlugin: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock('~/03.domain/repositories', () => ({
  useRepos: () => ({ plugin: mocks.plugin, catalogPlugin: { getMy: async () => [] } }),
}))
vi.mock('~/03.domain/session', () => ({ useAuthStore: () => ({ user: { role: 'admin' } }) }))
vi.mock('~/01.shared/composables/use-toast', () => ({ useToast: () => mocks.toast }))
vi.mock('~/01.shared/locales/i18n', () => ({ i18n: { global: { t: (key: string) => key } } }))

const record = { pluginId: 'demo', manifestUrl: '/demo.json', userId: 1, isEnabled: false }
const instance = { id: record.pluginId, name: 'Demo', version: '1' }
const host = { beginChange: () => () => {}, loadRemotePlugin: vi.fn(), uninstall: vi.fn() }
let pinia: ReturnType<typeof createPinia>

beforeEach(() => {
  vi.resetAllMocks()
  setAuthQueryScope('1')
  pinia = createPinia()
  createApp({}).use(pinia).use(PiniaColada).provide(PLUGIN_HOST, host)
  mocks.plugin.getMyPlugins.mockResolvedValue([record])
  host.loadRemotePlugin.mockImplementation(async () => {
    if (!pluginRegistry.plugins.includes(instance))
      pluginRegistry.plugins.push(instance)

    return instance
  })
  host.uninstall.mockImplementation(async () => pluginRegistry.plugins.splice(0))
})
afterEach(() => {
  disposePinia(pinia)
  pluginRegistry.plugins.splice(0)
  setAuthQueryScope(null)
})

it('keeps the plugin disabled if activation fails and allows a retry', async () => {
  const store = usePluginsStore(pinia)
  host.loadRemotePlugin.mockResolvedValueOnce(null)
  await store.toggleRemotePlugin(record, true)
  expect(mocks.toast.success).not.toHaveBeenCalled()
  expect(mocks.toast.error).toHaveBeenCalledOnce()
  expect(mocks.plugin.updatePlugin).not.toHaveBeenCalled()
  mocks.plugin.updatePlugin.mockResolvedValueOnce({ ...record, isEnabled: true })
  await store.toggleRemotePlugin(record, true)
  expect(mocks.plugin.updatePlugin).toHaveBeenCalledWith(record.pluginId, { isEnabled: true })
  expect(mocks.toast.success).toHaveBeenCalledOnce()
})

it.each([false, true])('rolls back only newly activated plugins on install failure (already active: %s)', async (active) => {
  if (active)
    pluginRegistry.plugins.push(instance)

  mocks.plugin.installPlugin.mockRejectedValueOnce(new Error('Rejected'))
  const store = usePluginsStore(pinia)
  expect(await store.installPluginByUrl(record.manifestUrl)).toBe(false)
  expect(pluginRegistry.plugins).toEqual(active ? [instance] : [])
  expect(mocks.toast.success).not.toHaveBeenCalled()
})

it('rolls back an enable if the server refuses to change the setting', async () => {
  mocks.plugin.updatePlugin.mockRejectedValueOnce(new Error('Rejected'))
  await usePluginsStore(pinia).toggleRemotePlugin(record, true)
  expect(host.uninstall).toHaveBeenCalledWith(record.pluginId)
  expect(mocks.toast.success).not.toHaveBeenCalled()
})

it('preserves activation when a fresh server list confirms a write with a lost response', async () => {
  const store = usePluginsStore(pinia)
  await flushPromises()
  mocks.plugin.installPlugin.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  mocks.plugin.getMyPlugins.mockResolvedValue([{ ...record, isEnabled: true }])
  expect(await store.installPluginByUrl(record.manifestUrl)).toBe(true)
  expect(mocks.plugin.getMyPlugins).toHaveBeenCalledWith({ networkOnly: true })
  expect(host.uninstall).not.toHaveBeenCalled()
  expect(mocks.toast.success).toHaveBeenCalledOnce()
})

it('does not send two installs when a button is pressed twice', async () => {
  const store = usePluginsStore(pinia)
  mocks.plugin.installPlugin.mockResolvedValue({ ...record, isEnabled: true })
  expect(await Promise.all([store.installPluginByUrl(record.manifestUrl), store.installPluginByUrl(record.manifestUrl)])).toEqual([true, true])
  expect(mocks.plugin.installPlugin).toHaveBeenCalledOnce()
  expect(mocks.toast.success).toHaveBeenCalledOnce()
})

it('unloads the active plugin after confirming a lost disable response', async () => {
  mocks.plugin.updatePlugin.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  await usePluginsStore(pinia).toggleRemotePlugin(record, false)
  expect(mocks.plugin.getMyPlugins).toHaveBeenCalledWith({ networkOnly: true })
  expect(host.uninstall).toHaveBeenCalledWith(record.pluginId)
  expect(mocks.toast.info).toHaveBeenCalledOnce()
})

it('ignores a late disable after a session change', async () => {
  const pending = deferred<typeof record>()
  mocks.plugin.updatePlugin.mockReturnValueOnce(pending.promise)
  const task = usePluginsStore(pinia).toggleRemotePlugin(record, false)
  await flushPromises()
  setAuthQueryScope('2')
  pending.resolve(record)
  await task
  expect(host.uninstall).not.toHaveBeenCalled()
  expect(mocks.toast.info).not.toHaveBeenCalled()
})
