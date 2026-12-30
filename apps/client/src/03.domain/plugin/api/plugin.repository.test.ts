import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred } from '~/01.shared/composables/__tests__/helpers'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { DefaultPluginRepository } from './plugin.repository'

const mocks = vi.hoisted(() => ({
  getMyPlugins: vi.fn(),
  installPlugin: vi.fn(),
  updatePlugin: vi.fn(),
  uninstallPlugin: vi.fn(),
}))

vi.mock('~/00.infrastructure/http/api.service', () => ({
  api: { plugins: mocks },
  BASE_API_URL: 'https://test.example/',
}))

describe('plugin repository', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    setAuthQueryScope('5')
  })

  afterEach(() => {
    localStorage.clear()
    setAuthQueryScope(null)
  })

  it('never activates a plugin with an invalid enabled flag', async () => {
    mocks.getMyPlugins.mockResolvedValue([
      {
        userId: 5,
        pluginId: 'dialogue-trainer',
        manifestUrl: 'https://cdn.example.test/manifest.json',
        isEnabled: 'broken-bool',
      },
    ])

    const repo = new DefaultPluginRepository()
    const plugins = await repo.getMyPlugins()

    expect(plugins).toEqual([
      {
        userId: 5,
        pluginId: 'dialogue-trainer',
        manifestUrl: 'https://cdn.example.test/manifest.json',
        settings: null,
        isEnabled: false,
      },
    ])
  })

  it('only resumes confirmed installations for the same account after restarting offline', async () => {
    const record = {
      userId: 5,
      pluginId: 'demo',
      manifestUrl: '/demo.json',
      isEnabled: true,
      settings: null,
    }
    mocks.getMyPlugins.mockResolvedValueOnce([record]).mockRejectedValue(new TypeError('Failed to fetch'))
    await new DefaultPluginRepository().getMyPlugins()
    const repo = new DefaultPluginRepository()
    await expect(repo.getMyPlugins()).resolves.toEqual([record])
    setAuthQueryScope('6')
    await expect(repo.getMyPlugins()).resolves.toEqual([])
    setAuthQueryScope('5')
    mocks.updatePlugin.mockResolvedValueOnce({ ...record, isEnabled: false })
    await repo.updatePlugin('demo', { isEnabled: false })
    await expect(repo.getMyPlugins()).resolves.toEqual([{ ...record, isEnabled: false }])
    mocks.uninstallPlugin.mockResolvedValueOnce({ success: true })
    await repo.uninstallPlugin('demo')
    await expect(new DefaultPluginRepository().getMyPlugins()).resolves.toEqual([])
  })

  it('forgets an old offline selection after a fresh server denial', async () => {
    const repo = new DefaultPluginRepository()
    mocks.getMyPlugins.mockResolvedValueOnce([{ userId: 5, pluginId: 'demo', manifestUrl: '/demo.json', isEnabled: true }])
    await repo.getMyPlugins()
    mocks.getMyPlugins.mockRejectedValueOnce({ status: 403 }).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(repo.getMyPlugins()).rejects.toMatchObject({ status: 403 })
    await expect(repo.getMyPlugins()).resolves.toEqual([])
  })

  it('keeps a confirmed disable if an earlier read finishes later', async () => {
    const repo = new DefaultPluginRepository()
    const older = deferred<unknown[]>()
    const record = {
      userId: 5,
      pluginId: 'demo',
      manifestUrl: '/demo.json',
      isEnabled: false,
      settings: null,
    }
    mocks.getMyPlugins.mockReturnValueOnce(older.promise).mockRejectedValue(new TypeError('Failed to fetch'))
    const list = repo.getMyPlugins()
    mocks.updatePlugin.mockResolvedValueOnce(record)
    await repo.updatePlugin('demo', { isEnabled: false })
    older.resolve([{ ...record, isEnabled: true }])
    await expect(list).resolves.toEqual([record])
    await expect(repo.getMyPlugins({ networkOnly: true })).rejects.toThrow('Failed to fetch')
    await expect(repo.getMyPlugins()).resolves.toEqual([record])
  })

  it('delegates installPlugin, updatePlugin, and uninstallPlugin to api.plugins', async () => {
    const installed = {
      userId: 5,
      pluginId: 'dialogue-trainer',
      manifestUrl: 'https://cdn.example.test/manifest.json',
      settings: '{}',
      isEnabled: true,
    }
    mocks.installPlugin.mockResolvedValue(installed)
    mocks.updatePlugin.mockResolvedValue({ ...installed, isEnabled: false })
    mocks.uninstallPlugin.mockResolvedValue({ success: true })

    const repo = new DefaultPluginRepository()

    await expect(repo.installPlugin({
      pluginId: 'dialogue-trainer',
      manifestUrl: 'https://cdn.example.test/manifest.json',
      settings: '{}',
      isEnabled: true,
    })).resolves.toEqual(installed)

    await expect(repo.updatePlugin('dialogue-trainer', { isEnabled: false }))
      .resolves
      .toEqual({ ...installed, isEnabled: false })
    expect(mocks.updatePlugin).toHaveBeenCalledWith('dialogue-trainer', { isEnabled: false })

    await expect(repo.uninstallPlugin('dialogue-trainer')).resolves.toEqual({ success: true })
    expect(mocks.uninstallPlugin).toHaveBeenCalledWith('dialogue-trainer')
  })
})
