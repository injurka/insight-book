import type { DashboardStats } from '~/01.shared/types/models'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRepos } from '~/00.plugins/di'

export const useQueues = defineStore('queues', () => {
  const { admin } = useRepos()
  const stats = ref<DashboardStats>()
  const reported = ref<number>()
  const error = ref(false)
  let latest = 0
  async function refresh() {
    const id = ++latest
    const [counts, feedback] = await Promise.allSettled([admin.stats(), admin.listWordAnalysisFeedback({ scope: 'current', filter: 'reported', limit: 1 })])

    if (latest !== id)
      return

    stats.value = counts.status === 'fulfilled' ? counts.value : undefined
    reported.value = feedback.status === 'fulfilled' ? feedback.value.total : undefined
    error.value = counts.status === 'rejected' || feedback.status === 'rejected'
  }

  return { stats, reported, error, refresh }
})
