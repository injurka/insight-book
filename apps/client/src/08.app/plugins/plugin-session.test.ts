import plugin from '@injurka/insight-book-plugin-reading-insights'
import { PiniaColada } from '@pinia/colada'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, effectScope, reactive } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { deferred } from '~/01.shared/composables/__tests__/helpers'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { PLUGIN_HOST } from '~/03.domain/plugin'
import { DefaultPluginRepository } from '~/03.domain/plugin/api'
import { usePluginsStore } from '~/05.modules/settings/store/plugins.store'
import { createSessionPlugins } from '../providers/session'
import { setupPlugins } from './index'
import { pluginManager } from './plugin-manager'

const settings = reactive({ appLanguage: 'ru', builtInPluginOverrides: { 'grammar-rules': false } })
let repository: DefaultPluginRepository
const network = vi.hoisted(() => ({
  getMyPlugins: vi.fn(),
  updatePlugin: vi.fn(),
  loadRemote: vi.fn(),
  request: vi.fn(),
}))
vi.mock('@module-federation/enhanced/runtime', () => ({ init: vi.fn(), loadRemote: network.loadRemote, registerRemotes: vi.fn() }))
vi.mock('~/00.infrastructure/http/api.service', () => ({
  BASE_API_URL: 'https://test.example',
  request: network.request,
  api: { plugins: network },
}))
vi.mock('~/03.domain/plugin/storage', () => ({
  pluginStorageScope: () => 'test',
  saveCachedPlugin: vi.fn(),
  getCachedPlugin: vi.fn(),
  removeCachedPlugin: vi.fn(),
}))
vi.mock('~/03.domain/session', () => ({ useAuthStore: () => ({ user: { role: 'user' } }) }))
vi.mock('~/01.shared/composables/use-toast', () => ({ useToast: () => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }) }))
vi.mock('~/03.domain/repositories', () => ({ useRepos: () => ({ plugin: repository, learning: {}, dictionary: {}, catalogPlugin: { getMy: async () => [] } }) }))
vi.mock('~/03.domain/settings', () => ({ useGlobalSettingsStore: () => settings }))
vi.mock('~/03.domain/learning', () => ({ learningScope: () => null }))
vi.mock('~/03.domain/network', () => ({ useNetworkStore: () => ({ effectiveOffline: true }) }))
vi.mock('./text-analysis', () => ({ textAnalysis: {} }))
vi.mock('~/03.domain/plugin/built-in-plugins', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/03.domain/plugin/built-in-plugins')>()

  return { ...actual, builtInPlugins: actual.builtInPlugins.filter(plugin => ['reading-insights', 'grammar-rules'].includes(plugin.id)) }
})

const record = { userId: 1, pluginId: plugin.id, manifestUrl: '/reading.json', isEnabled: true }
const disabled = { ...record, isEnabled: false }
let pinia: ReturnType<typeof createPinia>
const router = createRouter({ routes: [{ path: '/', component: {} }], history: createMemoryHistory() })

beforeEach(() => {
  vi.resetAllMocks()
  setAuthQueryScope('1')
  network.request.mockResolvedValue({ ...plugin, entryUrl: './remote.js' })
  network.loadRemote.mockResolvedValue({ default: plugin })
  repository = new DefaultPluginRepository()
  pinia = createPinia()
})
afterEach(async () => {
  await pluginManager.unloadRemotePlugins(router)
  disposePinia(pinia)
  setAuthQueryScope(null)
  localStorage.clear()
})

async function setup(enabled: boolean) {
  const app = createApp({}).use(pinia).use(PiniaColada)
  network.getMyPlugins.mockResolvedValue([enabled ? record : disabled])
  const session = createSessionPlugins(router, repository, app)
  app.provide(PLUGIN_HOST, {
    beginChange: session.beginChange,
    loadRemotePlugin: (url, expectedId) => pluginManager.loadRemotePlugin(url, router, { app, expectedId }),
    uninstall: session.uninstall,
  })
  const store = usePluginsStore(pinia)
  await session.activate()
  await flushPromises()

  return { app, session, store }
}

it('keeps the active route when a session refresh reads the old flag during enable', async () => {
  const { session, store } = await setup(false)
  const ready = deferred<void>()
  const response = deferred<typeof record>()
  network.updatePlugin.mockImplementationOnce(() => {
    ready.resolve()

    return response.promise
  })
  const enabling = store.toggleRemotePlugin(disabled, true)
  await ready.promise
  await session.activate()
  network.getMyPlugins.mockResolvedValue([record])
  response.resolve(record)
  expect(await enabling).toBe(true)
  await flushPromises()
  expect(store.remotePlugins[0].isEnabled).toBe(true)
  expect(pluginManager.getWidgets('reader:header-actions')).toHaveLength(1)
  expect(router.hasRoute('plugin-reading-insights-index')).toBe(true)
})

it('removes a plugin confirmed disabled on the next read after losing both responses', async () => {
  const { store } = await setup(true)
  expect(pluginManager.plugins).toContain(plugin)
  network.updatePlugin.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  network.getMyPlugins.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue([disabled])
  await store.toggleRemotePlugin(record, false)
  await flushPromises()
  expect(store.remotePlugins[0].isEnabled).toBe(false)
  expect(pluginManager.plugins).not.toContain(plugin)
  expect(pluginManager.uiWidgets).toEqual([])
  expect(router.hasRoute('plugin-reading-insights-index')).toBe(false)
})

it('restores a rolled back plugin when the next server response confirms activation', async () => {
  const { store } = await setup(false)
  network.updatePlugin.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  network.getMyPlugins.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue([record])
  await store.toggleRemotePlugin(disabled, true)
  await vi.dynamicImportSettled()
  await flushPromises()
  expect(store.remotePlugins[0].isEnabled).toBe(true)
  expect(pluginManager.getWidgets('reader:header-actions')).toHaveLength(1)
  expect(router.hasRoute('plugin-reading-insights-index')).toBe(true)
})

it('keeps the remote with a disabled built-in counterpart when another built-in changes', async () => {
  const { app } = await setup(false)
  const scope = effectScope()
  await scope.run(() => setupPlugins(app, router))
  await pluginManager.loadRemotePlugin(record.manifestUrl, router, { app, expectedId: record.pluginId })

  try {
    settings.builtInPluginOverrides['grammar-rules'] = true
    await vi.dynamicImportSettled()
    expect(pluginManager.plugins.some(item => item.id === 'grammar-rules')).toBe(true)
    expect(pluginManager.plugins).toContain(plugin)
    expect(router.hasRoute('plugin-reading-insights-index')).toBe(true)
  }
  finally {
    settings.builtInPluginOverrides['grammar-rules'] = false
    await vi.dynamicImportSettled()
    scope.stop()
  }
})
