import type { CacheStatsSummary } from './offline-eviction'
import { getCacheLimit, getCacheScope } from './cache-context'
import { collectScopeCacheStats, evictLruForScope } from './offline-eviction'
import { getTrackedScopeBytes } from './offline-quota'

export const storageCache = {
  async availableCacheBytes() {
    const scope = getCacheScope()
    const max = getCacheLimit()
    const device = await storageCache.getStorageEstimate()
    const used = scope ? await getTrackedScopeBytes(scope) : 0

    return Math.max(0, Math.min(max > 0 ? max - used : Infinity, device?.quota ? device.quota - device.usage : Infinity))
  },

  async evictLru(bytesToFree: number): Promise<number> {
    const scope = getCacheScope()

    if (!scope)
      return 0

    return evictLruForScope(scope, bytesToFree)
  },

  async getStorageEstimate(): Promise<{ usage: number, quota: number } | null> {
    if (navigator.storage && navigator.storage.estimate) {
      try {
        const estimate = await navigator.storage.estimate()

        return { usage: estimate.usage || 0, quota: estimate.quota || 0 }
      }
      catch {
        return null
      }
    }

    return null
  },

  async requestPersistentStorage(): Promise<boolean> {
    if (navigator.storage && navigator.storage.persist) {
      try {
        return await navigator.storage.persist()
      }
      catch {
        return false
      }
    }

    return false
  },

  async getCacheStats(): Promise<CacheStatsSummary> {
    const scope = getCacheScope()

    if (!scope)
      return { bookStats: {}, totalDictionaryWords: 0, totalSizeBytes: 0 }

    try {
      return await collectScopeCacheStats(scope)
    }
    catch (error) {
      console.warn('[OfflineService] Failed to compute cache stats:', error)

      return { bookStats: {}, totalDictionaryWords: 0, totalSizeBytes: 0 }
    }
  },
}
