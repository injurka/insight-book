import type { CacheStatsSummary } from '~/01.shared/types/models/cache'
import { useToastStore } from '~/01.shared/notifications/toast.store'
import { useRepos } from '~/03.domain/repositories'

export const useCacheStore = defineStore('cache', () => {
  const repos = useRepos()
  const stats = ref<CacheStatsSummary | null>(null)

  const deviceStorage = ref<{ usage: number, quota: number } | null>(null)
  const isPersisted = ref(false)

  const isLoading = ref(false)

  async function loadStats() {
    isLoading.value = true

    try {
      isPersisted.value = await repos.storage.requestPersistentStorage()

      deviceStorage.value = await repos.storage.getStorageEstimate()

      stats.value = await repos.storage.getCacheStats()
    }
    catch (err) {
      console.error('[CacheStore] Error loading stats:', err)
      useToastStore().error('Ошибка загрузки статистики кэша')
    }
    finally {
      isLoading.value = false
    }
  }

  async function clearBookCache(bookId: number) {
    await repos.storage.clearBookCache(bookId)
    useToastStore().success('Кэш книги очищен')
    await loadStats()
  }

  return {
    stats,
    deviceStorage,
    isPersisted,
    isLoading,
    loadStats,
    clearBookCache,
  }
})
