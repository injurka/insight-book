import type { ActionStats } from '../model'
import { computed, onMounted, ref, watch } from 'vue'
import { useRepos } from '~/03.domain/repositories'

export function useTokenStats() {
  const repos = useRepos()
  const tokensData = ref<{
    stats: {
      action: string
      inputTokens: number
      outputTokens: number
      audioInputSeconds?: number
      audioOutputSeconds?: number
      cost: number | null
    }[]
    daily: unknown[]
    totalCost: number | null
  } | null>(null)
  const isTokensLoading = ref(true)
  const selectedPeriod = ref<'today' | 'week' | 'all'>('all')

  let revision = 0
  async function fetchTokensInfo() {
    const current = ++revision

    try {
      isTokensLoading.value = true
      tokensData.value = null
      const result = await repos.activity.getTokens(selectedPeriod.value)

      if (current === revision)
        tokensData.value = result
    }
    catch (e) {
      console.error('Failed to load token usage:', e)
    }
    finally {
      if (current === revision)
        isTokensLoading.value = false
    }
  }

  onMounted(() => {
    fetchTokensInfo()
  })

  watch(selectedPeriod, () => {
    fetchTokensInfo()
  })

  const totalTokens = computed(() => {
    if (!tokensData.value)
      return { input: 0, output: 0 }

    return tokensData.value.stats.reduce((acc, curr) => {
      acc.input += curr.inputTokens
      acc.output += curr.outputTokens

      return acc
    }, { input: 0, output: 0 })
  })

  const totalCost = computed(() => tokensData.value?.totalCost || 0)

  const tokensByAction = computed<ActionStats[]>(() => {
    if (!tokensData.value)
      return []

    const result = tokensData.value.stats.map(s => ({
      action: s.action,
      input: s.inputTokens,
      output: s.outputTokens,
      cost: s.cost || 0,
      audioInputSeconds: s.audioInputSeconds || 0,
      audioOutputSeconds: s.audioOutputSeconds || 0,
    }))

    result.sort((a, b) => (b.input + b.output) - (a.input + a.output))

    return result
  })

  return {
    isTokensLoading,
    totalTokens,
    totalCost,
    tokensByAction,
    selectedPeriod,
    fetchTokensInfo,
  }
}
