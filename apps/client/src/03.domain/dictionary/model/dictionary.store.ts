import type { UserDictItem } from '~/01.shared/types/models'
import { useMutation, useQueryCache } from '@pinia/colada'
import { useToast } from '~/01.shared/composables/use-toast'
import { queryKeys, scopedQueryFilter } from '~/01.shared/lib/query-keys'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useRepos } from '~/03.domain/repositories'
import { useDecksStore } from './decks.store'
import { useDictionaryFiltersStore } from './dictionary-filters.store'
import { useDictionaryWords } from './dictionary-words.state'
import { usePagedDictionary } from './use-paged-dictionary'

export const useDictionaryStore = defineStore('dictionary', () => {
  const toast = useToast()
  const queryCache = useQueryCache()
  const repos = useRepos()

  const decksStore = useDecksStore()
  const filtersStore = useDictionaryFiltersStore()

  const words = useDictionaryWords()
  const isManualLoading = ref(false)

  onScopeDispose(registerSessionCleanup(() => {
    words.value = []
    filtersStore.clearSelection()
    isManualLoading.value = false
  }))

  const pagination = usePagedDictionary()

  const { decks } = storeToRefs(decksStore)
  const {
    searchTerm,
    selectedLanguage,
    selectedDeckId,
    selectedDifficulty,
    selectedStatus,
    selectedWordIds,
  } = storeToRefs(filtersStore)

  // Computed counts
  const availableLanguages = computed<string[]>(() => pagination.metadata.value?.languages || [])
  const filteredWords = computed<UserDictItem[]>(() => words.value)
  const filteredCount = computed(() => pagination.metadata.value?.total || 0)
  const totalWords = computed(() => pagination.metadata.value?.totalWords || 0)
  const deckCounts = computed(() => pagination.metadata.value?.deckCounts || [])

  async function fetchDictionary(force = true) {
    isManualLoading.value = true

    try {
      if (force)
        await queryCache.invalidateQueries(scopedQueryFilter(queryKeys.dictionary.all), false)

      await Promise.all([
        pagination.reload(force),
        decksStore.fetchDecks(force),
      ])
    }
    catch (e) {
      console.warn('Could not fetch dictionary:', e)
    }
    finally {
      isManualLoading.value = false
    }
  }

  const { mutateAsync: deleteWordMutation, isLoading: isDeletingWord } = useMutation({
    mutation: async (item: UserDictItem) => repos.dictionary.remove(item.word, item.language),
    async onSuccess(_, item) {
      words.value = words.value.filter(w => w.id !== item.id)

      await fetchDictionary()
      toast.success('Слово удалено')
    },
    onError(e) {
      toast.error(e instanceof Error ? e.message : 'Не удалось удалить слово')
    },
  })

  async function deleteWord(item: UserDictItem) {
    try {
      await deleteWordMutation(item)
    }
    catch {
      // caught
    }
  }

  // Delegated methods
  const fetchDecks = async () => decksStore.fetchDecks()
  const createDeck = async (name: string, language: string) => decksStore.createDeck(name, language)
  const updateDeck = async (id: number, name: string) => decksStore.updateDeck(id, name)
  const deleteDeck = async (id: number, mode: 'keep' | 'delete_all' | 'delete_exclusive' = 'keep') => {
    if (!await decksStore.deleteDeck(id, mode))
      return false

    await fetchDictionary()

    return true
  }
  const toggleWordSelection = (id: number) => filtersStore.toggleWordSelection(id)
  const clearSelection = () => filtersStore.clearSelection()
  const selectAllFiltered = () => filtersStore.selectAllFiltered(pagination.filter.value, filteredCount.value)
  async function selectedWordsForExport() {
    if (filtersStore.allMatching)
      await pagination.loadAll()

    return words.value.filter(word => filtersStore.isSelected(word.id))
  }
  const bulkDelete = async () => {
    if (!await filtersStore.bulkDelete())
      return false

    await fetchDictionary()

    return true
  }
  const bulkMoveToDecks = async (deckIds: number[]) => {
    if (!await filtersStore.bulkMoveToDecks(deckIds))
      return false

    await fetchDictionary()

    return true
  }

  const isLoading = computed(() => {
    return isManualLoading.value
      || pagination.isLoading.value
      || isDeletingWord.value
      || decksStore.isLoading
  })

  return {
    words,
    decks,
    isLoading,
    searchTerm,
    selectedLanguage,
    selectedDeckId,
    selectedDifficulty,
    selectedStatus,
    availableLanguages,
    filteredWords,
    filteredCount,
    totalWords,
    deckCounts,
    isLoadingMore: pagination.isLoading,
    loadError: pagination.error,
    loadMore: pagination.loadMore,
    retryLoad: pagination.retry,
    getWord: (word: string, language?: string) => repos.dictionary.get(word, language),
    selectedWordIds,
    selectedCount: computed(() => filtersStore.selectedCount),
    isSelected: filtersStore.isSelected,
    selectedWordsForExport,

    fetchDictionary,
    fetchDecks,
    createDeck,
    updateDeck,
    deleteDeck,
    deleteWord,
    toggleWordSelection,
    clearSelection,
    selectAllFiltered,
    bulkDelete,
    bulkMoveToDecks,
  }
})
