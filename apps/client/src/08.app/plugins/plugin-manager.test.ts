import type { InsightBookPlugin, InsightBookPluginContext } from '@injurka/insight-book-plugin-api'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { request } from '~/00.infrastructure/http/api.service'
import { deferred } from '~/01.shared/composables/__tests__/helpers'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { usePluginManager } from './plugin-manager'

const { mockLoadRemote, mockRegisterRemotes, mockInit } = vi.hoisted(() => ({
  mockLoadRemote: vi.fn(),
  mockRegisterRemotes: vi.fn(),
  mockInit: vi.fn(),
}))

vi.mock('@module-federation/enhanced/runtime', () => ({
  init: mockInit,
  registerRemotes: mockRegisterRemotes,
  loadRemote: mockLoadRemote,
}))

vi.mock('~/03.domain/repositories', () => ({
  useRepos: () => ({
    learning: {},
    dictionary: {
      submitReview: vi.fn(),
    },
  }),
}))

vi.mock('~/00.infrastructure/http/api.service', () => ({
  BASE_API_URL: 'https://api.example.com',
  request: vi.fn().mockResolvedValue({ success: true, from: 'mockRequest' }),
  api: {
    llm: {
      generate: vi.fn().mockResolvedValue({ success: true, text: 'mock generated text' }),
    },
    books: {
      list: vi.fn().mockResolvedValue([]),
    },
    dictionary: {},
  },
}))

vi.mock('~/03.domain/plugin/storage', () => ({
  pluginStorageScope: () => 'test',
  saveCachedPlugin: vi.fn(),
  getCachedPlugin: vi.fn(),
  removeCachedPlugin: vi.fn(),
}))

function createTestComponent(name: string) {
  return defineComponent({
    name,
    setup() {
      return () => h('div', name)
    },
  })
}

function createTestPlugin(overrides: Partial<InsightBookPlugin> = {}): InsightBookPlugin {
  return {
    id: 'test-plugin',
    name: 'Test Plugin',
    version: '1.0.0',
    ...overrides,
  }
}

function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: createTestComponent('HomePage') },
    ],
  })
}

describe('usePluginManager - install', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => { })
    vi.spyOn(console, 'error').mockImplementation(() => { })
  })

  it('adds plugin pages to the router with derived paths and names', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin({
      pages: {
        index: createTestComponent('PluginIndex'),
        settings: createTestComponent('PluginSettings'),
      },
    })

    await manager.install(null, router, [plugin])

    expect(router.hasRoute('plugin-test-plugin-index')).toBe(true)
    expect(router.hasRoute('plugin-test-plugin-settings')).toBe(true)

    const indexRoute = router.getRoutes().find(route => route.name === 'plugin-test-plugin-index')
    const settingsRoute = router.getRoutes().find(route => route.name === 'plugin-test-plugin-settings')
    expect(indexRoute?.path).toBe('/plugin/test-plugin')
    expect(settingsRoute?.path).toBe('/plugin/test-plugin/settings')
  })

  it('pushes the plugin into plugins list after successful activation', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const activate = vi.fn()
    const plugin = createTestPlugin({ activate })

    await manager.install(null, router, [plugin])

    expect(activate).toHaveBeenCalledTimes(1)
    expect(manager.plugins).toHaveLength(1)
    expect(manager.plugins[0].id).toBe('test-plugin')
  })

  it('registers UI widgets via plugin context into correct positions', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const widgetComponent = createTestComponent('TrainingWidget')

    const plugin = createTestPlugin({
      activate(ctx: InsightBookPluginContext) {
        ctx.registerUIWidget(
          'dictionary:training-modes',
          'training-widget',
          widgetComponent,
          { level: 1 },
        )
        ctx.registerUIWidget('reader:header-actions', 'header-widget', widgetComponent)
        ctx.registerUIWidget('srs-card:toolbar-actions', 'srs-toolbar-widget', widgetComponent)
        ctx.registerUIWidget('srs-card:below-toolbar', 'srs-below-widget', widgetComponent)
      },
    })

    await manager.install(null, router, [plugin])

    expect(manager.uiWidgets).toHaveLength(4)

    const trainingWidgets = manager.getWidgets('dictionary:training-modes')
    expect(trainingWidgets).toHaveLength(1)
    expect(trainingWidgets[0]).toMatchObject({
      id: 'training-widget',
      position: 'dictionary:training-modes',
      pluginId: 'test-plugin',
      props: { level: 1 },
    })

    const headerWidgets = manager.getWidgets('reader:header-actions')
    expect(headerWidgets).toHaveLength(1)
    expect(headerWidgets[0].id).toBe('header-widget')

    const srsToolbarWidgets = manager.getWidgets('srs-card:toolbar-actions')
    expect(srsToolbarWidgets).toHaveLength(1)
    expect(srsToolbarWidgets[0].id).toBe('srs-toolbar-widget')

    const srsBelowWidgets = manager.getWidgets('srs-card:below-toolbar')
    expect(srsBelowWidgets).toHaveLength(1)
    expect(srsBelowWidgets[0].id).toBe('srs-below-widget')

    expect(manager.getWidgets('settings:custom-tab')).toHaveLength(0)
  })

  it('adds navigation items via plugin context', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()

    const plugin = createTestPlugin({
      activate(ctx: InsightBookPluginContext) {
        ctx.addNavigationItem({ title: 'Test', routeName: 'plugin-test-plugin-index' })
      },
    })

    await manager.install(null, router, [plugin])

    expect(manager.navItems).toHaveLength(1)
    expect(manager.navItems[0].routeName).toBe('plugin-test-plugin-index')
  })

  it('removes nav items with arbitrary routeName on uninstall', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()

    const plugin = createTestPlugin({
      activate(ctx: InsightBookPluginContext) {
        ctx.addNavigationItem({ title: 'Custom', routeName: 'totally-custom-route' })
      },
    })

    await manager.install(null, router, [plugin])
    expect(manager.navItems).toHaveLength(1)

    await manager.uninstall('test-plugin', router)
    expect(manager.navItems).toHaveLength(0)
  })

  it('skips installation when plugin with same id is already installed', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin()

    await manager.install(null, router, [plugin])
    await manager.install(null, router, [plugin])

    expect(manager.plugins).toHaveLength(1)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('already installed'))
  })

  it('publishes the route only after asynchronous activation succeeds', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const loaded = deferred<void>()
    const plugin = createTestPlugin({
      pages: { index: createTestComponent('PluginIndex') },
      activate: () => loaded.promise,
    })
    const task = manager.install(null, router, [plugin])
    expect(router.hasRoute('plugin-test-plugin-index')).toBe(false)
    loaded.resolve()
    await task
    expect(router.hasRoute('plugin-test-plugin-index')).toBe(true)
  })

  it('rolls back routes and does not register plugin when activation fails', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin({
      deactivate: vi.fn(),
      pages: {
        index: createTestComponent('BrokenIndex'),
        extra: createTestComponent('BrokenExtra'),
      },
      activate() {
        throw new Error('activation boom')
      },
    })

    await manager.install(null, router, [plugin])

    expect(manager.plugins).toHaveLength(0)
    expect(plugin.deactivate).toHaveBeenCalledOnce()
    expect(router.hasRoute('plugin-test-plugin-index')).toBe(false)
    expect(router.hasRoute('plugin-test-plugin-extra')).toBe(false)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Failed to activate plugin'), expect.any(Error))
  })

  it('activates a plugin only once during concurrent installation', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    let finishActivation: () => void = () => {}

    const pending = new Promise<void>((resolve) => {
      finishActivation = resolve
    })
    const activate = vi.fn(async (ctx: InsightBookPluginContext) => {
      ctx.addNavigationItem({ title: 'Test page', routeName: 'plugin-test-plugin-index' })
      await pending
    })
    const plugin = createTestPlugin({ activate })

    const firstInstall = manager.install(null, router, [plugin])
    await manager.install(null, router, [plugin])
    finishActivation()
    await firstInstall

    expect(activate).toHaveBeenCalledTimes(1)
    expect(manager.plugins).toHaveLength(1)
    expect(manager.navItems).toHaveLength(1)
  })

  it('cleans failed activation registrations before a retry', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    let shouldFail = true
    const plugin = createTestPlugin({
      activate(ctx: InsightBookPluginContext) {
        ctx.addNavigationItem({ title: 'Test page', routeName: 'plugin-test-plugin-index' })
        ctx.registerUIWidget('reader:header-actions', 'scroll-widget', createTestComponent('Scroll'))

        if (shouldFail)
          throw new Error('activation failed after registration')
      },
    })

    await manager.install(null, router, [plugin])
    expect(manager.navItems).toHaveLength(0)
    expect(manager.uiWidgets).toHaveLength(0)
    shouldFail = false
    await manager.install(null, router, [plugin])
    expect(manager.plugins).toHaveLength(1)
    expect(manager.navItems).toHaveLength(1)
    expect(manager.uiWidgets).toHaveLength(1)
    await manager.uninstall(plugin.id, router)
    expect(manager.navItems).toHaveLength(0)
  })

  it('ignores repeated navigation registration for the same plugin route', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin({
      activate(ctx: InsightBookPluginContext) {
        ctx.addNavigationItem({ title: 'Test page', routeName: 'scroll' })
        ctx.addNavigationItem({ title: 'Test page', routeName: 'scroll' })
        ctx.addNavigationItem({ title: 'Settings', routeName: 'settings' })
      },
    })

    await manager.install(null, router, [plugin])
    expect(manager.navItems.map(item => item.routeName)).toEqual(['scroll', 'settings'])
    await manager.uninstall(plugin.id, router)
    expect(manager.navItems).toHaveLength(0)
  })

  it('installs plugin without pages and without activate hook', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin()

    await manager.install(null, router, [plugin])

    expect(manager.plugins).toHaveLength(1)
    expect(router.getRoutes()).toHaveLength(1) // only the initial home route
  })
})

describe('usePluginManager - widgets registry', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => { })
    vi.spyOn(console, 'error').mockImplementation(() => { })
  })

  it('registerUIWidget replaces an existing widget with the same owner and id', () => {
    const manager = usePluginManager()
    const first = createTestComponent('First')
    const second = createTestComponent('Second')

    manager.registerUIWidget(
      'plugin-a',
      'reader:header-actions',
      'widget-1',
      first,
    )
    manager.registerUIWidget(
      'plugin-a',
      'reader:header-actions',
      'widget-1',
      second,
      { v: 2 },
    )

    expect(manager.uiWidgets).toHaveLength(1)
    expect(manager.uiWidgets[0].component.name).toBe('Second')
    expect(manager.uiWidgets[0].pluginId).toBe('plugin-a')
    expect(manager.uiWidgets[0].props).toEqual({ v: 2 })
  })

  it('unregisterUIWidget removes only the matching widget', () => {
    const manager = usePluginManager()

    manager.registerUIWidget(
      'plugin-a',
      'reader:header-actions',
      'widget-1',
      createTestComponent('A'),
    )
    manager.registerUIWidget(
      'plugin-b',
      'reader:header-actions',
      'widget-1',
      createTestComponent('B'),
    )
    expect(manager.uiWidgets).toHaveLength(2)
    manager.unregisterUIWidget('plugin-a', 'widget-1')

    expect(manager.uiWidgets).toHaveLength(1)
    expect(manager.uiWidgets[0].pluginId).toBe('plugin-b')

    // Unregistering an unknown id is a no-op
    manager.unregisterUIWidget('plugin-b', 'unknown')
    expect(manager.uiWidgets).toHaveLength(1)
  })
})

describe('usePluginManager - uninstall', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => { })
    vi.spyOn(console, 'error').mockImplementation(() => { })
  })

  async function installFullPlugin() {
    const manager = usePluginManager()
    const router = createTestRouter()
    const deactivate = vi.fn()

    const plugin = createTestPlugin({
      pages: {
        index: createTestComponent('PluginIndex'),
        settings: createTestComponent('PluginSettings'),
      },
      activate(ctx: InsightBookPluginContext) {
        ctx.registerUIWidget('dictionary:training-modes', 'training-widget', createTestComponent('TrainingWidget'))
        ctx.registerUIWidget('reader:header-actions', 'header-widget', createTestComponent('HeaderWidget'))
        ctx.addNavigationItem({ title: 'Test', routeName: 'plugin-test-plugin-index' })
        ctx.addNavigationItem({ title: 'Settings', routeName: 'plugin-test-plugin-settings' })
      },
      deactivate,
    })

    await manager.install(null, router, [plugin])

    return { manager, router, plugin, deactivate }
  }

  it('removes routes, widgets, nav items and calls deactivate on uninstall', async () => {
    const { manager, router, deactivate } = await installFullPlugin()

    expect(manager.plugins).toHaveLength(1)
    expect(manager.uiWidgets).toHaveLength(2)
    expect(manager.navItems).toHaveLength(2)
    expect(router.hasRoute('plugin-test-plugin-index')).toBe(true)
    expect(router.hasRoute('plugin-test-plugin-settings')).toBe(true)

    await manager.uninstall('test-plugin', router)

    expect(deactivate).toHaveBeenCalledTimes(1)
    expect(manager.plugins).toHaveLength(0)
    expect(manager.uiWidgets).toHaveLength(0)
    expect(manager.navItems).toHaveLength(0)
    expect(router.hasRoute('plugin-test-plugin-index')).toBe(false)
    expect(router.hasRoute('plugin-test-plugin-settings')).toBe(false)
  })

  it('removes only widgets belonging to the uninstalled plugin', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()

    const pluginA = createTestPlugin({
      id: 'plugin-a',
      activate(ctx: InsightBookPluginContext) {
        ctx.registerUIWidget('reader:header-actions', 'widget-a', createTestComponent('A'))
      },
    })
    const pluginB = createTestPlugin({
      id: 'plugin-b',
      activate(ctx: InsightBookPluginContext) {
        ctx.registerUIWidget('reader:header-actions', 'widget-b', createTestComponent('B'))
      },
    })

    await manager.install(null, router, [pluginA, pluginB])
    await manager.uninstall('plugin-a', router)

    expect(manager.uiWidgets).toHaveLength(1)
    expect(manager.uiWidgets[0].id).toBe('widget-b')
    expect(manager.plugins).toHaveLength(1)
    expect(manager.plugins[0].id).toBe('plugin-b')
  })

  it('uninstalls plugin even when deactivate throws', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin({
      pages: { index: createTestComponent('PluginIndex') },
      deactivate() {
        throw new Error('deactivation boom')
      },
    })

    await manager.install(null, router, [plugin])
    await manager.uninstall('test-plugin', router)

    expect(manager.plugins).toHaveLength(0)
    expect(router.hasRoute('plugin-test-plugin-index')).toBe(false)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Error during deactivation'), expect.any(Error))
  })

  it('warns and does nothing when uninstalling a plugin that is not installed', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()

    await manager.uninstall('missing-plugin', router)

    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('"missing-plugin" is not installed'))
    expect(manager.plugins).toHaveLength(0)
  })
})

describe('usePluginManager - loadRemotePlugin', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => { })
    vi.spyOn(console, 'error').mockImplementation(() => { })
  })

  it('fetches manifest, loads remote module and installs the plugin', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin({
      pages: { index: createTestComponent('RemoteIndex') },
    })

    vi.mocked(request).mockResolvedValueOnce({
      id: 'test-plugin',
      name: 'Test Plugin',
      version: '1.0.0',
      entryUrl: './remoteEntry.js',
    })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'test-plugin',
        name: 'Test Plugin',
        version: '1.0.0',
        entryUrl: './remoteEntry.js',
      }),
    }))
    mockLoadRemote.mockResolvedValue({ default: plugin })

    const result = await manager.loadRemotePlugin('https://plugins.example.com/test/manifest.json', router)

    expect(result).toBe(plugin)
    expect(mockInit).toHaveBeenCalledWith({ name: 'insight_book_host', remotes: [] })
    expect(mockRegisterRemotes).toHaveBeenCalledWith([{
      name: 'plugin_test_plugin',
      entry: 'https://plugins.example.com/test/remoteEntry.js',
      type: 'module',
    }])
    expect(mockLoadRemote).toHaveBeenCalledWith('plugin_test_plugin/Plugin')
    expect(manager.plugins).toHaveLength(1)
    expect(router.hasRoute('plugin-test-plugin-index')).toBe(true)
  })

  it('shares simultaneous requests for the same manifest and activates exactly once', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const activate = vi.fn()
    const plugin = createTestPlugin({ activate })
    const url = '/test/manifest.json'
    vi.mocked(request).mockResolvedValueOnce({ ...plugin, entryUrl: './remote.js' })
    mockLoadRemote.mockResolvedValueOnce({ default: plugin })
    const first = manager.loadRemotePlugin(url, router)
    const second = manager.loadRemotePlugin(url, router)

    expect(await Promise.all([first, second])).toEqual([plugin, plugin])
    expect(activate).toHaveBeenCalledOnce()
    expect(mockLoadRemote).toHaveBeenCalledOnce()
  })

  it('unloads only remote registrations omitted from the latest enabled list', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const builtIn = createTestPlugin({ id: 'built-in' })
    const plugin = createTestPlugin({ pages: { extra: createTestComponent('Extra') }, deactivate: vi.fn() })
    await manager.install(null, router, [builtIn])
    vi.mocked(request).mockResolvedValueOnce({ ...plugin, entryUrl: './remote.js' })
    mockLoadRemote.mockResolvedValueOnce({ default: plugin })
    await manager.loadRemotePlugin('/demo.json', router)
    await router.push('/plugin/test-plugin/extra')
    await manager.unloadRemotePlugins(router, new Map([[plugin.id, '/demo.json']]))
    expect(manager.plugins).toEqual([builtIn, plugin])
    await manager.unloadRemotePlugins(router, new Map())
    expect(manager.plugins).toEqual([builtIn])
    expect(router.currentRoute.value.path).toBe('/')
    expect(plugin.deactivate).toHaveBeenCalledOnce()
  })

  it('cancels a pending session load when the user disables that plugin', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin({ activate: vi.fn() })
    vi.mocked(request).mockResolvedValueOnce({ ...plugin, entryUrl: './remote.js' })
    mockLoadRemote.mockImplementationOnce(async () => {
      await manager.uninstallRemotePlugin(plugin.id, router)

      return { default: plugin }
    })
    await expect(manager.loadRemotePlugin('/demo.json', router, { expectedId: plugin.id })).resolves.toBeNull()
    expect(plugin.activate).not.toHaveBeenCalled()
    expect(manager.plugins).toEqual([])
  })

  it('releases unfinished registrations immediately and ignores late activation in the next session', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const started = deferred<void>()
    const finish = deferred<void>()
    const old = vi.fn()
    const current = vi.fn()
    const plugin = createTestPlugin({
      pages: { index: createTestComponent('RemoteIndex') },
      deactivate: vi.fn(),
      async activate(ctx) {
        ctx.addNavigationItem({ title: 'Old', routeName: 'old' })
        ctx.events.on('change', old)
        started.resolve()
        await finish.promise
        ctx.registerUIWidget('library:summary', 'late', createTestComponent('Late'))
        ctx.events.on('change', old)
      },
    })
    const next = createTestPlugin({
      pages: plugin.pages,
      activate(ctx) {
        ctx.addNavigationItem({ title: 'Current', routeName: 'current' })
        ctx.events.on('change', current)
      },
    })
    vi.mocked(request).mockResolvedValueOnce({ ...plugin, entryUrl: './remote.js' })
    mockLoadRemote.mockResolvedValueOnce({ default: plugin })
    const previous = manager.loadRemotePlugin('/demo.json', router)
    await started.promise
    setAuthQueryScope('next-activation')
    await manager.unloadRemotePlugins(router)
    expect(await previous).toBeNull()
    manager.events.emit('change')
    expect(old).not.toHaveBeenCalled()
    expect(manager.navItems).toEqual([])
    expect(plugin.deactivate).toHaveBeenCalledOnce()
    vi.mocked(request).mockResolvedValueOnce({ ...plugin, entryUrl: './remote.js' })
    mockLoadRemote.mockResolvedValueOnce({ default: next })
    expect(await manager.loadRemotePlugin('/demo.json', router)).toBe(next)
    finish.resolve()
    await finish.promise
    expect(manager.plugins).toEqual([next])
    expect(manager.uiWidgets).toEqual([])
    expect(manager.navItems.map(item => item.title)).toEqual(['Current'])
    expect(router.hasRoute('plugin-test-plugin-index')).toBe(true)
    manager.events.emit('change')
    expect(current).toHaveBeenCalledOnce()
    expect(old).not.toHaveBeenCalled()
    await manager.unloadRemotePlugins(router)
  })

  it('cancels a stylesheet still loading at sign-out without removing its replacement', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin()
    const manifest = { ...plugin, entryUrl: './remote.js', styleUrl: './plugin.css' }
    const first = deferred<HTMLLinkElement>()
    const second = deferred<HTMLLinkElement>()
    const insert = vi.spyOn(document.head, 'appendChild')
      .mockImplementationOnce((node) => {
        first.resolve(node as HTMLLinkElement)

        return node
      })
      .mockImplementationOnce((node) => {
        second.resolve(node as HTMLLinkElement)

        return node
      })

    try {
      vi.mocked(request).mockResolvedValueOnce(manifest)
      const previous = manager.loadRemotePlugin('/demo.json', router)
      const old = await first.promise
      await manager.unloadRemotePlugins(router)
      expect(await previous).toBeNull()
      vi.mocked(request).mockResolvedValueOnce(manifest)
      mockLoadRemote.mockResolvedValueOnce({ default: plugin })
      const current = manager.loadRemotePlugin('/demo.json', router)
      const style = await second.promise
      const remove = vi.spyOn(style, 'remove')
      old.dispatchEvent(new Event('error'))
      style.dispatchEvent(new Event('load'))
      expect(await current).toBe(plugin)
      expect(remove).not.toHaveBeenCalled()
      await manager.unloadRemotePlugins(router)
      expect(remove).toHaveBeenCalledOnce()
    }
    finally {
      insert.mockRestore()
    }
  })

  it('replaces the federation entry when a new session installs the same id from a different URL', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin({ id: 'versioned' })

    for (const version of ['1', '2']) {
      vi.mocked(request).mockResolvedValueOnce({ ...plugin, version, entryUrl: './remote.js' })
      mockLoadRemote.mockResolvedValueOnce({ default: { ...plugin, version } })
      await manager.loadRemotePlugin(`/${version}/demo.json`, router, { expectedId: plugin.id })
      await manager.unloadRemotePlugins(router)
    }

    expect(mockRegisterRemotes).toHaveBeenLastCalledWith([expect.objectContaining({ entry: 'https://api.example.com/2/remote.js' })], { force: true })
  })

  it('drops plugins delivered after logout or with a different manifest id', async () => {
    const router = createTestRouter()
    const manager = usePluginManager()
    const plugin = createTestPlugin({ activate: vi.fn() })
    const url = '/test/manifest.json'
    vi.mocked(request).mockResolvedValueOnce({ ...plugin, entryUrl: './remote.js' })
    mockLoadRemote.mockImplementationOnce(async () => {
      setAuthQueryScope('next-session')

      return { default: plugin }
    })
    expect(await manager.loadRemotePlugin(url, router)).toBeNull()

    vi.mocked(request).mockResolvedValueOnce({ ...plugin, id: 'other', entryUrl: './remote.js' })
    mockLoadRemote.mockResolvedValueOnce({ default: plugin })
    expect(await manager.loadRemotePlugin(url, router)).toBeNull()
    expect(manager.plugins).toHaveLength(0)
    expect(plugin.activate).not.toHaveBeenCalled()
  })

  it('correctly resolves relative manifestUrl and entryUrl without throwing Invalid base URL', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()
    const plugin = createTestPlugin({ id: 'relative-plugin' })

    vi.mocked(request).mockResolvedValueOnce({
      id: 'relative-plugin',
      name: 'Relative Plugin',
      version: '1.0.0',
      entryUrl: './remoteEntry.js',
    })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'relative-plugin',
        name: 'Relative Plugin',
        version: '1.0.0',
        entryUrl: './remoteEntry.js',
      }),
    }))

    mockLoadRemote.mockResolvedValue({ default: plugin })

    const result = await manager.loadRemotePlugin('/api/catalog/plugins/files/relative-plugin/1.0.0/manifest.json', router)

    expect(result).toBe(plugin)
    expect(mockRegisterRemotes).toHaveBeenCalledWith([expect.objectContaining({
      name: 'plugin_relative_plugin',
      entry: expect.stringMatching(/\/api\/catalog\/plugins\/files\/relative-plugin\/1\.0\.0\/remoteEntry\.js$/),
      type: 'module',
    })])
  })

  it('returns null when manifest is invalid and offline cache is empty', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ name: 'no-id-no-entry' }),
    }))

    const result = await manager.loadRemotePlugin('https://plugins.example.com/broken/manifest.json', router)

    expect(result).toBeNull()
    expect(manager.plugins).toHaveLength(0)
    expect(mockLoadRemote).not.toHaveBeenCalled()
  })

  it('returns null when remote module does not export a default plugin', async () => {
    const manager = usePluginManager()
    const router = createTestRouter()

    vi.mocked(request).mockResolvedValueOnce({
      id: 'bad-plugin',
      name: 'Bad',
      version: '0.1.0',
      entryUrl: './remoteEntry.js',
    })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'bad-plugin',
        name: 'Bad',
        version: '0.1.0',
        entryUrl: './remoteEntry.js',
      }),
    }))
    mockLoadRemote.mockResolvedValue({})

    const result = await manager.loadRemotePlugin('https://plugins.example.com/bad/manifest.json', router)

    expect(result).toBeNull()
    expect(manager.plugins).toHaveLength(0)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Failed to load remote plugin'), expect.any(Error))
  })

  it('falls back to offline cache when manifest fetch fails', async () => {
    const { getCachedPlugin } = await import('~/03.domain/plugin/storage')
    const cachedPlugin = createTestPlugin({ id: 'cached-plugin' })

    vi.mocked(getCachedPlugin).mockResolvedValue({
      pluginId: 'cached-plugin',
      manifestUrl: 'https://plugins.example.com/cached/manifest.json',
      manifest: {
        id: 'cached-plugin',
        name: 'Cached',
        version: '2.0.0',
        entryUrl: './remoteEntry.js',
      },
      remoteEntryUrl: 'https://plugins.example.com/cached/remoteEntry.js',
      updatedAt: Date.now(),
    })

    vi.mocked(request).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    mockLoadRemote.mockResolvedValue({ default: cachedPlugin })

    const manager = usePluginManager()
    const router = createTestRouter()

    const result = await manager.loadRemotePlugin('https://plugins.example.com/cached/manifest.json', router)

    expect(result).toBe(cachedPlugin)
    expect(manager.plugins).toHaveLength(1)
    expect(manager.plugins[0].id).toBe('cached-plugin')
  })

  it('does not use a cached manifest after a server denial or invalid response', async () => {
    const { getCachedPlugin } = await import('~/03.domain/plugin/storage')
    const manager = usePluginManager()
    const router = createTestRouter()
    vi.mocked(request).mockRejectedValueOnce({ status: 403 }).mockResolvedValueOnce({ id: 'broken' })

    for (const url of ['/denied.json', '/invalid.json'])
      expect(await manager.loadRemotePlugin(url, router)).toBeNull()

    expect(getCachedPlugin).not.toHaveBeenCalled()
    expect(mockLoadRemote).not.toHaveBeenCalled()
  })

  it('checks the installed id before importing a remote module', async () => {
    const manager = usePluginManager()
    const manifest = { ...createTestPlugin(), entryUrl: './remote.js' }
    vi.mocked(request).mockResolvedValueOnce(manifest)
    expect(await manager.loadRemotePlugin('/test.json', createTestRouter(), { expectedId: 'other-id' })).toBeNull()
    expect(mockLoadRemote).not.toHaveBeenCalled()
  })
})

describe('usePluginManager - api facade', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('provides working request, llm, and client on ctx.api', async () => {
    const { api, request } = await import('~/00.infrastructure/http/api.service')
    const manager = usePluginManager()
    const router = createTestRouter()

    let capturedCtx: InsightBookPluginContext | null = null
    const plugin = createTestPlugin({
      activate(ctx: InsightBookPluginContext) {
        capturedCtx = ctx
      },
    })

    await manager.install(null, router, [plugin])

    expect(capturedCtx).not.toBeNull()
    const facade = capturedCtx!.api

    await expect(Reflect.apply(facade.dictionary.submitGrade, null, [1, 5])).rejects.toThrow(RangeError)
    await expect(Reflect.apply(facade.dictionary.updateWordStats, null, [1, 0])).rejects.toThrow(RangeError)

    // Test llm.generate
    const signal = new AbortController().signal
    const llmRes = await facade.llm.generate({ prompt: 'hello', action: 'test' }, { signal })
    expect(api.llm.generate).toHaveBeenCalledWith({ prompt: 'hello', action: 'test' }, { signal })
    expect(llmRes).toEqual({ success: true, text: 'mock generated text' })

    // Test request
    const reqRes = await facade.request('/api/custom-endpoint', { method: 'POST', body: { a: 1 } })
    expect(request).toHaveBeenCalledWith('/api/custom-endpoint', expect.objectContaining({
      method: 'POST',
      body: { a: 1 },
    }))
    expect(reqRes).toEqual({ success: true, from: 'mockRequest' })

    // Test client object presence
    expect(facade.client).toBe(api)
  })
})

describe('plugin hardening - scoped context, cleanup, and error boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => { })
    vi.spyOn(console, 'warn').mockImplementation(() => { })
  })

  it('renders a lazy plugin page inside its error boundary', async () => {
    const { flushPromises, mount } = await import('@vue/test-utils')
    const manager = usePluginManager()
    const router = createTestRouter()
    const loadPage = vi.fn(async () => ({ default: createTestComponent('LazyPluginPage') }))

    await manager.install(null, router, [createTestPlugin({ pages: { index: loadPage } })])
    expect(loadPage).not.toHaveBeenCalled()

    await router.push('/plugin/test-plugin')
    const wrapper = mount(RouterView, { global: { plugins: [router] } })

    try {
      await flushPromises()
      expect(wrapper.get('.kit-error-boundary__content').text()).toBe('LazyPluginPage')
    }
    finally {
      wrapper.unmount()
    }
  })

  it('isolates plugin contexts by pluginId so installing plugin B does not clobber plugin A', async () => {
    const {
      clearPluginContext,
      createPluginContextScope,
      getPluginContext,
      setPluginContext,
    } = await import('@injurka/insight-book-plugin-api')
    const manager = usePluginManager()
    const router = createTestRouter()

    const pluginA = createTestPlugin({
      id: 'isolated-a',
      activate(ctx: InsightBookPluginContext) {
        setPluginContext(ctx)
      },
    })
    const pluginB = createTestPlugin({
      id: 'isolated-b',
      activate(ctx: InsightBookPluginContext) {
        setPluginContext(ctx)
      },
    })

    await manager.install(null, router, [pluginA, pluginB])

    const scopeA = createPluginContextScope('isolated-a')
    const scopeB = createPluginContextScope('isolated-b')

    expect(scopeA.getContext()?.pluginId).toBe('isolated-a')
    expect(scopeB.getContext()?.pluginId).toBe('isolated-b')
    expect(scopeA.getContext()).not.toBe(scopeB.getContext())

    await manager.uninstall('isolated-a', router)
    expect(getPluginContext('isolated-a')).toBeNull()
    expect(getPluginContext('isolated-b')?.pluginId).toBe('isolated-b')

    clearPluginContext('isolated-b')
    expect(getPluginContext('isolated-b')).toBeNull()
  })

  it('cleans up scoped event listeners, i18n keys, and cached plugin records on uninstall', async () => {
    const { i18n } = await import('~/01.shared/locales/i18n')
    const { removeCachedPlugin } = await import('~/03.domain/plugin/storage')
    const manager = usePluginManager()
    const router = createTestRouter()
    const eventSpy = vi.fn()

    const plugin = createTestPlugin({
      id: 'cleanup-plugin',
      activate(ctx: InsightBookPluginContext) {
        ctx.events.on('reader:page-changed', eventSpy)
        ctx.registerTranslations({
          en: { greeting: 'Hello from plugin' },
          ru: { greeting: 'Привет от плагина' },
        })
      },
    })

    await manager.install(null, router, [plugin])

    manager.events.emit('reader:page-changed', { page: 1 })
    expect(eventSpy).toHaveBeenCalledTimes(1)

    const enBefore = i18n.global.getLocaleMessage('en') as { plugins?: Record<string, unknown> }
    expect(enBefore.plugins?.['cleanup-plugin']).toEqual({ greeting: 'Hello from plugin' })

    await manager.uninstall('cleanup-plugin', router)

    manager.events.emit('reader:page-changed', { page: 2 })
    expect(eventSpy).toHaveBeenCalledTimes(1)

    const enAfter = i18n.global.getLocaleMessage('en') as { plugins?: Record<string, unknown> }
    expect(enAfter.plugins?.['cleanup-plugin']).toBeUndefined()
    expect(removeCachedPlugin).toHaveBeenCalledWith('cleanup-plugin')
  })

  it('isolates a throwing plugin widget inside KitErrorBoundary without crashing the host', async () => {
    const { mount } = await import('@vue/test-utils')
    const { nextTick } = await import('vue')
    const { KitErrorBoundary } = await import('@injurka/insight-book-ui-kit')

    let shouldThrow = true
    const BrokenWidget = defineComponent({
      name: 'BrokenWidget',
      setup() {
        return () => {
          if (shouldThrow)
            throw new Error('Widget exploded')

          return h('span', { class: 'widget-ok' }, 'Recovered!')
        }
      },
    })

    const HostWrapper = defineComponent({
      setup() {
        return () => h('div', [
          h('div', { class: 'host-content' }, 'Host still alive'),
          h(KitErrorBoundary, { label: 'broken-plugin', compact: true }, {
            default: () => h(BrokenWidget),
          }),
        ])
      },
    })

    const wrapper = mount(HostWrapper)
    await nextTick()
    expect(wrapper.find('.host-content').text()).toBe('Host still alive')
    expect(wrapper.find('[role="alert"]').text()).toContain('broken-plugin')

    shouldThrow = false
    await wrapper.find('.kit-error-boundary__retry').trigger('click')
    await nextTick()
    expect(wrapper.find('.widget-ok').text()).toBe('Recovered!')
    wrapper.unmount()
  })
})
