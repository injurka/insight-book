import { afterEach, expect, it, vi } from 'vitest'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import 'fake-indexeddb/auto'

const server = vi.hoisted(() => ({ url: 'https://server.example/one/' }))
vi.mock('~/00.infrastructure/http/api.service', () => ({
  get BASE_API_URL() { return server.url },
}))

const { offlineDb } = await import('~/00.infrastructure/database/offline-db')
const { getCachedPlugin, removeCachedPlugin, saveCachedPlugin } = await import('./plugin-storage')
const manifest = { id: 'demo', name: 'Demo', version: '1', entryUrl: './remote.js' }
const manifestUrl = '/demo/manifest.json'

afterEach(async () => {
  setAuthQueryScope(null)
  await offlineDb.cachedPlugins.clear()
})

it('keeps offline manifests private to the original API base and account', async () => {
  setAuthQueryScope('1')
  await saveCachedPlugin(
    manifest.id,
    manifestUrl,
    manifest,
    'https://server.example/demo/remote.js',
  )
  offlineDb.close()
  await offlineDb.open()
  expect((await getCachedPlugin(manifestUrl))?.manifest).toEqual(manifest)
  expect(await getCachedPlugin(manifest.id)).toBeNull()
  server.url = 'https://server.example/two/'
  expect(await getCachedPlugin(manifestUrl)).toBeNull()
  server.url = 'https://server.example/one/'
  setAuthQueryScope('2')
  expect(await getCachedPlugin(manifestUrl)).toBeNull()
  await removeCachedPlugin(manifest.id)
  setAuthQueryScope('1')
  expect((await getCachedPlugin(manifestUrl))?.manifest).toEqual(manifest)
  await removeCachedPlugin(manifest.id)
  expect(await getCachedPlugin(manifestUrl)).toBeNull()
})
