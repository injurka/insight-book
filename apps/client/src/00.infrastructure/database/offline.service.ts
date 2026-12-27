import { analysisCache } from './analysis-cache'
import { bookCache } from './book-cache'
import { getCacheScope } from './cache-context'
import { dictionaryCache } from './dictionary-cache'
import { imageCache } from './image-cache'
import { pageCache } from './page-cache'
import { storageCache } from './storage-cache'
import { ttsCache } from './tts-cache'

export type { OfflineServiceHandlers } from './cache-context'
export { configureOfflineService, getAppLanguage, getCacheScope } from './cache-context'
export type { BookCacheStat, CacheStatsSummary } from './offline-eviction'

export const offlineService = {
  getCacheScope,
  ...analysisCache,
  ...bookCache,
  ...dictionaryCache,
  ...imageCache,
  ...pageCache,
  ...storageCache,
  ...ttsCache,
}
