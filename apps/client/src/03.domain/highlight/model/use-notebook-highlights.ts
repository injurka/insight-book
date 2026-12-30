import type { HighlightChanges } from '../contract'
import type { Highlight } from '~/01.shared/types/models'
import { useQuery, useQueryCache } from '@pinia/colada'
import { computed } from 'vue'
import { useScopedMutation } from '~/01.shared/composables/use-scoped-mutation'
import { queryKeys, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { useRepos } from '~/03.domain/repositories'

export function useNotebookHighlights(enabled: () => boolean) {
  const { highlights: repository } = useRepos()
  const cache = useQueryCache()
  const list = useQuery({
    key: () => scopedQueryKey(queryKeys.highlights.all),
    query: () => repository.list(),
    enabled,
  })
  const highlights = computed(() => enabled() ? list.data.value ?? [] : [])

  function commit(id: number, patch: (items: Highlight[]) => Highlight[]) {
    const bookId = highlights.value.find(h => h.id === id)?.bookId
    const keys = [scopedQueryKey(queryKeys.highlights.all)]

    if (bookId !== undefined)
      keys.push(scopedQueryKey(queryKeys.highlights.byBookId(bookId)))

    for (const key of keys) {
      const current = cache.getQueryData<Highlight[]>(key)

      if (current) {
        cache.cancelQueries({ key, exact: true })
        cache.setQueryData(key, patch(current))
      }
    }
  }

  const { mutateAsync: update } = useScopedMutation(({ id, changes }: { id: number, changes: HighlightChanges }) => repository.update(id, changes), (updated, { id }) => commit(id, items => items.map(h => h.id === id ? { ...h, ...updated } : h)))
  const { mutateAsync: remove } = useScopedMutation((id: number) => repository.delete(id), (_, id) => commit(id, items => items.filter(h => h.id !== id)))

  return {
    highlights,
    isLoading: list.isLoading,
    error: list.error,
    update,
    remove,
  }
}
