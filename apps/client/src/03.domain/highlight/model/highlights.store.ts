import type { Highlight, LlmAnalysis } from '~/01.shared/types/models'
import { useQuery, useQueryCache } from '@pinia/colada'
import { computed, onScopeDispose, ref } from 'vue'
import { useScopedMutation } from '~/01.shared/composables/use-scoped-mutation'
import { queryKeys, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useRepos } from '~/03.domain/repositories'

export type { Highlight }

export const useHighlightsStore = defineStore('highlights', () => {
  const repos = useRepos()
  const queryCache = useQueryCache()
  const currentBookId = ref<number | null>(null)

  const {
    data: highlightsData,
    isLoading: isQueryLoading,
    refetch: refetchHighlightsQuery,
  } = useQuery<Highlight[]>({
    key: () => scopedQueryKey(queryKeys.highlights.byBookId(currentBookId.value)),
    query: async () => {
      const id = currentBookId.value

      if (id === null)
        return []

      return repos.highlights.list(id)
    },
    enabled: () => currentBookId.value !== null,
  })

  const highlights = computed(() => currentBookId.value === null ? [] : highlightsData.value ?? [])

  async function commitHighlights(bookId: number, patch: (items: Highlight[]) => Highlight[]) {
    const key = scopedQueryKey(queryKeys.highlights(bookId))
    const filter = { key, exact: true }
    const previous = queryCache.getQueryData<Highlight[]>(key)
    const notebook = scopedQueryKey(queryKeys.highlights.all)
    const all = queryCache.getQueryData<Highlight[]>(notebook)

    if (all) {
      queryCache.cancelQueries({ key: notebook, exact: true })
      queryCache.setQueryData(notebook, patch(all))
    }

    // A standalone quote can be created without first loading the complete list.
    if (previous) {
      queryCache.cancelQueries(filter)
      const next = patch(previous)
      queryCache.setQueryData(key, next)
      await repos.highlights.saveLocalHighlights(bookId, next)
    }

    void queryCache.invalidateQueries(filter)
  }

  async function fetchHighlights(bookId: number) {
    currentBookId.value = bookId

    try {
      await refetchHighlightsQuery()
    }
    catch (err) {
      console.error('Failed to fetch highlights', err)
    }
  }

  const { mutateAsync: createHighlightMutation } = useScopedMutation((data: Parameters<typeof repos.highlights.create>[0]) => repos.highlights.create(data), (highlight, { bookId }) => commitHighlights(bookId, items =>
    items.some(item => item.id === highlight.id) ? items : [...items, highlight]))

  const { mutateAsync: deleteHighlightMutation } = useScopedMutation(({ id }: { id: number, bookId: number | null }) => repos.highlights.delete(id), (_, { id, bookId }) => {
    if (bookId !== null)
      return commitHighlights(bookId, items => items.filter(item => item.id !== id))
  })

  async function createHighlight(data: {
    bookId: number
    text: string
    color: string
    mangaAnchor?: string | null
    pageNum: number
    chapter?: string | null
    translation?: string | null
    note?: string | null
    analysisData?: LlmAnalysis | null
  }) {
    try {
      return await createHighlightMutation(data)
    }
    catch (err) {
      console.error('Failed to create highlight', err)
      throw err
    }
  }

  async function deleteHighlight(id: number) {
    try {
      await deleteHighlightMutation({ id, bookId: currentBookId.value })
    }
    catch (err) {
      console.error('Failed to delete highlight', err)
      throw err
    }
  }

  function clear() {
    currentBookId.value = null
  }

  onScopeDispose(registerSessionCleanup(clear))

  return {
    highlights,
    isLoading: isQueryLoading,
    fetchHighlights,
    createHighlight,
    deleteHighlight,
    clear,
  }
})
