import type { CacheStatsSummary } from '~/01.shared/types/models/cache'

export interface IStorageRepository {
  loadFont: (family: string) => Promise<ArrayBuffer | undefined>
  saveFont: (family: string, buffer: ArrayBuffer) => Promise<void>
  removeFont: (family: string) => Promise<void>
  availableCacheBytes: () => Promise<number>
  getStorageEstimate: () => Promise<{ usage: number, quota: number } | null>
  requestPersistentStorage: () => Promise<boolean>
  getCacheStats: () => Promise<CacheStatsSummary>
  clearBookCache: (bookId: number) => Promise<void>
}
