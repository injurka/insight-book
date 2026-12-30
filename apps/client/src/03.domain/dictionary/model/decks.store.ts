import type { DictDeck } from '~/01.shared/types/models'
import { useMutation, useQuery, useQueryCache } from '@pinia/colada'
import { computed } from 'vue'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { useToast } from '~/01.shared/composables/use-toast'
import { captureQueryScope, queryKeys, scopedQueryFilter, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { useRepos } from '~/03.domain/repositories'
import { useAuthStore } from '~/03.domain/session'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { useDictionaryFiltersStore } from './dictionary-filters.store'
import { useDictionaryWords } from './dictionary-words.state'
import { dictionaryWriteError } from './dictionary-write-error'

export const useDecksStore = defineStore('decks', () => {
  const dictionaryWords = useDictionaryWords()
  const repos = useRepos()
  const toast = useToast()
  const { trackEvent } = useTracking()
  const queryCache = useQueryCache()
  const authStore = useAuthStore()
  const settings = useGlobalSettingsStore()

  const decksKey = () => scopedQueryKey([...queryKeys.decks.all, settings.appLanguage])

  const {
    data: decksData,
    isLoading: isDecksLoading,
    refetch: refetchDecks,
    refresh: refreshDecks,
  } = useQuery<DictDeck[]>({
    key: decksKey,
    query: async () => {
      return repos.dictionary.getDecks()
    },
    enabled: () => !!authStore.user || authStore.isSingleMode,
  })

  const decks = computed(() => decksData.value ?? [])

  function captureDeckScope() {
    const active = captureQueryScope()
    const language = settings.appLanguage

    return { isCurrent: () => active() && language === settings.appLanguage }
  }

  async function commitDecks(next: DictDeck[], isCurrent: () => boolean) {
    if (!isCurrent())
      return false

    const key = decksKey()
    queryCache.cancelQueries({ key, exact: true })
    queryCache.setQueryData(key, next)
    await repos.dictionary.saveLocalDecks(next)

    if (!isCurrent())
      return false

    void queryCache.invalidateQueries(scopedQueryFilter(queryKeys.decks.all))
    void queryCache.invalidateQueries(scopedQueryFilter(queryKeys.dictionary.all))

    return true
  }

  async function fetchDecks(force = true) {
    try {
      await (force ? refetchDecks() : refreshDecks())
    }
    catch (e) {
      console.warn('Could not fetch decks:', e)
    }
  }

  const { mutateAsync: createDeckMutation, isLoading: isCreatingDeck } = useMutation({
    onMutate: captureDeckScope,
    mutation: async ({ name, language }: { name: string, language: string }) => repos.dictionary.createDeck({ name, language }),
    async onSuccess(newDeck, { language }, { isCurrent }) {
      if (!await commitDecks([...decks.value, newDeck], isCurrent))
        return

      toast.success('Колода создана')
      trackEvent('deck_created', { language })
    },
    onError(e) {
      toast.error(e instanceof Error ? e.message : 'Ошибка создания колоды')
    },
  })

  async function createDeck(name: string, language: string) {
    return createDeckMutation({ name, language })
  }

  const { mutateAsync: updateDeckMutation, isLoading: isUpdatingDeck } = useMutation({
    onMutate: captureDeckScope,
    mutation: async ({ id, name }: { id: number, name: string }) => repos.dictionary.updateDeck(id, { name }),
    async onSuccess(_, { id, name }, { isCurrent }) {
      const updated = decks.value.map(deck => deck.id === id ? { ...deck, name } : deck)

      if (!await commitDecks(updated, isCurrent))
        return

      trackEvent('deck_updated', { deckId: id })
      toast.success('Название колоды обновлено')
    },
    onError(e) {
      toast.error(e instanceof Error ? e.message : 'Ошибка обновления колоды')
    },
  })

  async function updateDeck(id: number, name: string) {
    try {
      await updateDeckMutation({ id, name })
    }
    catch {
      // caught
    }
  }

  const { mutateAsync: deleteDeckMutation, isLoading: isDeletingDeck } = useMutation({
    onMutate: captureDeckScope,
    mutation: async ({ id, mode }: { id: number, mode: 'keep' | 'delete_all' | 'delete_exclusive' }) => repos.dictionary.deleteDeck(id, mode),
    async onSuccess(_, { id }, { isCurrent }) {
      if (!await commitDecks(decks.value.filter(deck => deck.id !== id), isCurrent))
        return

      const filtersStore = useDictionaryFiltersStore()

      if (filtersStore.selectedDeckId.includes(id)) {
        filtersStore.selectedDeckId = filtersStore.selectedDeckId.filter(d => d !== id)

        if (filtersStore.selectedDeckId.length === 0)
          filtersStore.selectedDeckId = ['all']
      }

      dictionaryWords.value = dictionaryWords.value.map(word => word.deckIds?.includes(id)
        ? { ...word, deckIds: word.deckIds.filter(deckId => deckId !== id) }
        : word)

      toast.success('Колода удалена')
      trackEvent('deck_deleted', { deckId: id })
    },
  })

  async function deleteDeck(id: number, mode: 'keep' | 'delete_all' | 'delete_exclusive' = 'keep') {
    const { isCurrent } = captureDeckScope()

    try {
      await deleteDeckMutation({ id, mode })

      return isCurrent()
    }
    catch (error) {
      if (isCurrent())
        toast.error(dictionaryWriteError(error, error instanceof Error ? error.message : 'Ошибка удаления колоды'))

      return false
    }
  }

  const isLoading = computed(() => {
    return isDecksLoading.value
      || isCreatingDeck.value
      || isUpdatingDeck.value
      || isDeletingDeck.value
  })

  return {
    decks,
    isLoading,
    fetchDecks,
    createDeck,
    updateDeck,
    deleteDeck,
  }
})
