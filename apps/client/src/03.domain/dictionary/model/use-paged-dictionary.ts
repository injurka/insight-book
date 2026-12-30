import type { FilteredWords } from '@injurka/insight-book-contracts'
import type { DictionaryPage } from '~/01.shared/types/schemas/dictionary.schema'
import { useQuery } from '@pinia/colada'
import { refDebounced } from '@vueuse/core'
import { computed, shallowReactive, shallowRef, watch } from 'vue'
import { queryKeys, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { useRepos } from '~/03.domain/repositories'
import { useAuthStore } from '~/03.domain/session'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { useDictionaryFiltersStore } from './dictionary-filters.store'
import { useDictionaryWords } from './dictionary-words.state'

export function usePagedDictionary() {
  const dictionaryWords = useDictionaryWords()
  const repos = useRepos()
  const auth = useAuthStore()
  const settings = useGlobalSettingsStore()
  const filters = useDictionaryFiltersStore()
  const search = refDebounced(computed(() => filters.searchTerm), 300)
  const position = shallowRef<{ offset: number, beforeUpdatedAt?: string, beforeId?: number }>({ offset: 0 })
  const index = new Map<number, number>()
  const metadata = shallowRef<DictionaryPage | null>(null)
  const filter = computed<FilteredWords['filter']>(() => ({
    targetLang: settings.appLanguage,
    search: search.value,
    language: filters.selectedLanguage,
    decks: filters.selectedDeckId.join(',') || 'all',
    difficulties: filters.selectedDifficulty.join(',') || 'all',
    statuses: filters.selectedStatus.join(',') || 'all',
  }))
  const options = computed(() => ({ ...filter.value, limit: 50 }))
  const scope = computed(() => JSON.stringify(scopedQueryKey(queryKeys.dictionary.page(options.value, settings.appLanguage))))
  const key = computed(() => scopedQueryKey(queryKeys.dictionary.page({ ...options.value, ...position.value }, settings.appLanguage)))

  watch(scope, () => {
    position.value = { offset: 0 }
    index.clear()
    dictionaryWords.value = shallowReactive([])
    metadata.value = null
    filters.clearSelection()
  }, { immediate: true, flush: 'sync' })

  const {
    data,
    isLoading,
    error,
    refresh,
    refetch,
  } = useQuery({
    key: () => key.value,
    enabled: () => !!auth.user || auth.isSingleMode,
    refetchOnWindowFocus: false,
    query: async ({ signal }) => {
      const requestScope = scope.value
      const requestOffset = position.value.offset
      const page = await repos.dictionary.page({ ...options.value, ...position.value }, { signal })

      return { page, scope: requestScope, offset: requestOffset }
    },
  })

  watch(data, (result) => {
    if (!result || result.scope !== scope.value || result.offset !== position.value.offset)
      return

    const page = result.page

    if (result.offset === 0 || !metadata.value) {
      dictionaryWords.value = shallowReactive([])
      index.clear()
      metadata.value = page
    }
    else {
      metadata.value = {
        ...metadata.value,
        items: page.items,
        nextOffset: page.nextOffset,
        nextCursor: page.nextCursor,
        total: page.total,
      }
    }

    const words = dictionaryWords.value

    if (words.length !== index.size) {
      index.clear()
      words.forEach((word, i) => index.set(word.id, i))
    }

    for (const word of page.items) {
      const current = index.get(word.id)

      if (current === undefined) {
        index.set(word.id, words.length)
        words.push(word)
      }
      else {
        words[current] = word
      }
    }
  }, { immediate: true, flush: 'sync' })

  async function loadMore() {
    if (error.value)
      return

    if (!isLoading.value) {
      const page = metadata.value

      if (page?.nextOffset == null)
        return

      const last = page.nextCursor ?? page.items.at(-1)
      position.value = { offset: page.nextOffset, beforeId: last?.id, beforeUpdatedAt: last?.updatedAt }
    }

    await refresh()
  }

  async function reload(force = true) {
    if (force) {
      if (position.value.offset)
        position.value = { offset: 0 }

      filters.clearSelection()
    }

    const result = await (force ? refetch() : refresh())

    if (result.error)
      throw result.error
  }

  async function loadAll() {
    const requestScope = scope.value

    while (metadata.value?.nextOffset != null) {
      await loadMore()

      if (requestScope !== scope.value)
        throw new Error('Dictionary filters changed')

      if (error.value)
        throw error.value
    }
  }

  return {
    metadata,
    filter,
    isLoading,
    error,
    loadMore,
    reload,
    loadAll,
    retry: refetch,
  }
}
