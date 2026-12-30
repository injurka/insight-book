import type { InsightBookPluginManifest } from '@injurka/insight-book-plugin-api'
import { cloneForStorage, offlineDb } from '~/00.infrastructure/database/offline-db'
import { BASE_API_URL } from '~/00.infrastructure/http/api.service'
import { currentAccountId } from '~/01.shared/lib/query-keys'

export function pluginStorageScope() {
  const account = currentAccountId()

  if (!account)
    return null

  const url = new URL(BASE_API_URL || '/', window.location.origin)

  return JSON.stringify([url.origin, url.pathname.replace(/\/+$/, ''), account])
}

export interface CachedPluginRecord {
  pluginId: string
  manifestUrl: string
  manifest: InsightBookPluginManifest
  remoteEntryUrl: string
  updatedAt: number
}

export async function saveCachedPlugin(
  pluginId: string,
  manifestUrl: string,
  manifest: InsightBookPluginManifest,
  remoteEntryUrl: string,
): Promise<void> {
  const scope = pluginStorageScope()

  if (!scope)
    return

  try {
    await offlineDb.cachedPlugins.put({
      key: JSON.stringify([scope, manifestUrl]),
      pluginId,
      manifestUrl,
      manifest: cloneForStorage(manifest),
      remoteEntryUrl,
      updatedAt: Date.now(),
    })
  }
  catch (err) {
    console.warn('[Plugin Storage] Failed to save plugin to IndexedDB cache:', err)
  }
}

export async function getCachedPlugin(manifestUrl: string): Promise<CachedPluginRecord | null> {
  const scope = pluginStorageScope()

  if (!scope)
    return null

  try {
    const record = await offlineDb.cachedPlugins.get(JSON.stringify([scope, manifestUrl]))

    if (!record || record.manifestUrl !== manifestUrl || record.pluginId !== record.manifest.id)
      return null

    return {
      pluginId: record.pluginId,
      manifestUrl: record.manifestUrl,
      manifest: record.manifest,
      remoteEntryUrl: record.remoteEntryUrl,
      updatedAt: record.updatedAt,
    }
  }
  catch (err) {
    console.warn('[Plugin Storage] Failed to read plugin from IndexedDB cache:', err)

    return null
  }
}

export async function removeCachedPlugin(pluginId: string): Promise<void> {
  const scope = pluginStorageScope()

  if (!scope)
    return

  try {
    await offlineDb.cachedPlugins.where('pluginId').equals(pluginId).filter(record => record.key === JSON.stringify([scope, record.manifestUrl])).delete()
  }
  catch (err) {
    console.warn('[Plugin Storage] Failed to remove plugin from IndexedDB cache:', err)
  }
}
