import type { FilteredWords } from '@injurka/insight-book-contracts'
import type { UserDictItem } from '~/01.shared/types/models'
import { computed, ref } from 'vue'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { useToast } from '~/01.shared/composables/use-toast'
import { filterDictionary } from '~/01.shared/lib/filter-dictionary'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { useRepos } from '~/03.domain/repositories'
import { useDictionaryWords } from './dictionary-words.state'
import { dictionaryWriteError } from './dictionary-write-error'

export const useDictionaryFiltersStore = defineStore('dictionary-filters', () => {
  const dictionaryWords = useDictionaryWords()
  const repos = useRepos()
  const toast = useToast()
  const { trackEvent } = useTracking()

  const searchTerm = ref('')
  const selectedLanguage = ref('all')
  const selectedDeckId = ref<(number | 'all' | 'none')[]>(['all'])
  const selectedDifficulty = ref<(string | 'all' | 'none')[]>(['all'])
  const selectedStatus = ref<('all' | '0' | '1' | '2' | '3')[]>(['all'])
  const selectedWordIds = ref<Set<number>>(new Set())

  const allMatching = ref<{ filter: FilteredWords['filter'], total: number } | null>(null)
  const selectedCount = computed(() => allMatching.value
    ? Math.max(0, allMatching.value.total - selectedWordIds.value.size)
    : selectedWordIds.value.size)
  function isSelected(id: number) {
    return selectedWordIds.value.has(id) !== !!allMatching.value
  }
  function captureSelection() {
    // A flush may delay the operation while the user changes their selection.
    const selected = selectedWordIds.value
    const matching = allMatching.value
    const ids = [...selected]

    return {
      payload: matching ? { filter: matching.filter, excludedIds: ids } : ids,
      includes: (id: number) => selected.has(id) !== !!matching,
      clear() {
        if (selected === selectedWordIds.value && matching === allMatching.value)
          clearSelection()
      },
    }
  }

  const availableLanguages = computed<string[]>(() => {
    const langs = new Set<string>(dictionaryWords.value.map(wordItem => wordItem.language))

    return Array.from(langs)
  })

  const filteredWords = computed<UserDictItem[]>(() => {
    return filterDictionary(dictionaryWords.value, {
      search: searchTerm.value,
      language: selectedLanguage.value,
      decks: selectedDeckId.value.join(','),
      difficulties: selectedDifficulty.value.join(','),
      statuses: selectedStatus.value.join(','),
    })
  })

  function toggleWordSelection(id: number) {
    const next = new Set(selectedWordIds.value)

    if (next.has(id))
      next.delete(id)
    else
      next.add(id)

    selectedWordIds.value = next
  }

  function clearSelection() {
    allMatching.value = null

    if (selectedWordIds.value.size === 0)
      return

    selectedWordIds.value = new Set()
  }

  function selectAllFiltered(filter?: FilteredWords['filter'], total = 0) {
    clearSelection()

    if (filter) {
      allMatching.value = { filter, total }

      return
    }

    selectedWordIds.value = new Set(filteredWords.value.map(wordItem => wordItem.id))
  }

  async function bulkDelete() {
    const count = selectedCount.value

    if (!count)
      return false

    const isCurrent = captureQueryScope()
    const submitted = captureSelection()

    try {
      await repos.dictionary.bulkDelete(submitted.payload)

      if (!isCurrent())
        return false

      dictionaryWords.value = dictionaryWords.value.filter(wordItem => !submitted.includes(wordItem.id))
      submitted.clear()
      toast.success(`Удалено ${count} слов`)

      trackEvent('bulk_words_deleted', { count })

      return true
    }
    catch (error) {
      if (isCurrent())
        toast.error(dictionaryWriteError(error, 'Ошибка удаления'))

      return false
    }
  }

  async function bulkMoveToDecks(deckIds: number[]) {
    const count = selectedCount.value

    if (!count)
      return false

    const isCurrent = captureQueryScope()
    const submitted = captureSelection()

    try {
      await repos.dictionary.bulkMove(submitted.payload, deckIds)

      if (!isCurrent())
        return false

      dictionaryWords.value = dictionaryWords.value.map(word => submitted.includes(word.id)
        ? { ...word, deckIds: [...deckIds] }
        : word)
      submitted.clear()
      toast.success(`Перемещено ${count} слов`)

      trackEvent('bulk_words_moved', { count })

      return true
    }
    catch (error) {
      if (isCurrent())
        toast.error(dictionaryWriteError(error, 'Ошибка перемещения'))

      return false
    }
  }

  return {
    searchTerm,
    selectedLanguage,
    selectedDeckId,
    selectedDifficulty,
    selectedStatus,
    selectedWordIds,
    selectedCount,
    isSelected,
    allMatching,
    availableLanguages,
    filteredWords,
    toggleWordSelection,
    clearSelection,
    selectAllFiltered,
    bulkDelete,
    bulkMoveToDecks,
  }
})
