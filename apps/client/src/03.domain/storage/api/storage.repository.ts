import type { IStorageRepository } from '../contract'
import { offlineDb } from '~/00.infrastructure/database/offline-db'
import { offlineService } from '~/00.infrastructure/database/offline.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { StorageEstimateSchema } from '~/01.shared/types/schemas/storage.schema'

export class DefaultStorageRepository implements IStorageRepository {
  async loadFont(family: string) {
    return (await offlineDb.customFonts.get(family))?.buffer
  }

  async saveFont(family: string, buffer: ArrayBuffer) {
    await offlineDb.customFonts.put({ family, buffer, updatedAt: Date.now() })
  }

  async removeFont(family: string) {
    await offlineDb.customFonts.delete(family)
  }

  availableCacheBytes() {
    return offlineService.availableCacheBytes()
  }

  async getStorageEstimate() {
    const raw = await offlineService.getStorageEstimate()

    if (!raw)
      return raw

    return applyAcl(StorageEstimateSchema, raw, 'storage.getStorageEstimate()')
  }

  async requestPersistentStorage() {
    return offlineService.requestPersistentStorage()
  }

  async getCacheStats() {
    return offlineService.getCacheStats()
  }

  async clearBookCache(bookId: number) {
    await offlineService.clearBookCache(bookId)
  }
}

export const storageRepository: IStorageRepository = new DefaultStorageRepository()
