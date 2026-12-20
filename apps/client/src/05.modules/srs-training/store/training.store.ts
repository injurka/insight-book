import type { UserDictItem } from '~/01.shared/types/models'
import { computed, onScopeDispose, ref } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { Flashcard } from '~/03.domain/entities/flashcard.entity'
// Импортируем leaf-сторы из модуля dictionary — однонаправленная зависимость допустима
// (srs-training -> dictionary leaf stores, но не наоборот).
// Доступ к decks нужен только для resolving language по deckId.
import { useDecksStore } from '~/05.modules/dictionary/store/decks.store'
import { useDictionaryFiltersStore } from '~/05.modules/dictionary/store/dictionary-filters.store'

export const useTrainingStore = defineStore('training', () => {
  const repos = useRepos()
  const reviewQueue = ref<UserDictItem[]>([])
  const trainingMode = ref<'srs' | 'deep_dive' | 'cram' | 'match'>('srs')
  const isLoadingQueue = ref(false)

  onScopeDispose(registerSessionCleanup(() => {
    reviewQueue.value = []
    isLoadingQueue.value = false
  }))

  const newWordsQueueCount = computed(() => reviewQueue.value.filter(w => new Flashcard(w).isNew()).length)
  const learningWordsQueueCount = computed(() => reviewQueue.value.filter(w => new Flashcard(w).isLearning()).length)
  const reviewWordsQueueCount = computed(() => reviewQueue.value.filter(w => new Flashcard(w).isReview()).length)
  const totalReviewCount = computed(() => reviewQueue.value.length)

  function resolveLangToFetch(deckIdParam: (number | 'none' | 'all')[] | number | 'none' | 'all') {
    const filtersStore = useDictionaryFiltersStore()
    const decksStore = useDecksStore()
    const deckIdsArray = Array.isArray(deckIdParam) ? deckIdParam : [deckIdParam]

    if (deckIdsArray.length && deckIdsArray.every(id => typeof id === 'number')) {
      const languages = new Set(deckIdsArray.map(id => decksStore.decks.find(deck => deck.id === id)?.language))

      return languages.size === 1 ? [...languages][0] ?? 'all' : 'all'
    }

    return filtersStore.selectedLanguage
  }

  function shuffleArray<T>(arr: T[]) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]]
    }
  }

  async function fetchTrainingQueue(opts: {
    mode: 'srs' | 'deep_dive' | 'cram' | 'match'
    deckId: (number | 'none' | 'all')[] | number | 'none' | 'all'
    difficulty: string[]
  }) {
    trainingMode.value = opts.mode
    isLoadingQueue.value = true

    try {
      const langToFetch = resolveLangToFetch(opts.deckId)
      const queue = await repos.dictionary.getReviewQueue({
        lang: langToFetch,
        mode: opts.mode,
        deckId: opts.deckId,
        difficulty: !opts.difficulty.length || opts.difficulty.includes('all') ? 'all' : opts.difficulty.join(','),
      })

      if (opts.mode === 'srs') {
        shuffleArray(queue)
      }

      reviewQueue.value = queue
    }
    catch (e) {
      console.warn('Could not fetch queue:', e)
      reviewQueue.value = []
      throw e
    }
    finally {
      isLoadingQueue.value = false
    }
  }

  return {
    reviewQueue,
    trainingMode,
    isLoadingQueue,
    newWordsQueueCount,
    learningWordsQueueCount,
    reviewWordsQueueCount,
    totalReviewCount,
    fetchTrainingQueue,
  }
})
