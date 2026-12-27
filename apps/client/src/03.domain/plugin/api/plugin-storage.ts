import type { InsightBookPluginManifest } from '@injurka/insight-book-plugin-api'
import { cloneForStorage, offlineDb } from '~/00.infrastructure/database/offline-db'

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
  try {
    const base = {
      pluginId,
      manifestUrl,
      manifest: cloneForStorage(manifest),
      remoteEntryUrl,
      updatedAt: Date.now(),
    }

    await offlineDb.cachedPlugins.put({ key: pluginId, ...base })

    // Keep a URL index as well: the manifest URL is what is available when
    // loading an offline plugin before its manifest can be read.
    if (manifestUrl !== pluginId)
      await offlineDb.cachedPlugins.put({ key: manifestUrl, ...base })
  }
  catch (err) {
    console.warn('[Plugin Storage] Failed to save plugin to IndexedDB cache:', err)
  }
}

export async function getCachedPlugin(key: string): Promise<CachedPluginRecord | null> {
  try {
    const record = await offlineDb.cachedPlugins.get(key)

    if (!record)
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
  try {
    await offlineDb.cachedPlugins.where('pluginId').equals(pluginId).delete()
  }
  catch (err) {
    console.warn('[Plugin Storage] Failed to remove plugin from IndexedDB cache:', err)
  }
}
