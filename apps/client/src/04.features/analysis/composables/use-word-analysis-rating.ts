import type { WordAnalysisFeedbackReason, WordAnalysisFeedbackState, WordAnalysisFeedbackTarget, WordAnalysisVote } from '@injurka/insight-book-contracts'
import type { WordAnalysisRatingSource, WordAnalysisRatingStatus } from '../model'
import { serializeWordAnalysis } from '@injurka/insight-book-contracts'
import { useI18n } from 'vue-i18n'
import { useToast } from '~/01.shared/composables/use-toast'
import { useRepos } from '~/03.domain/repositories'

export function useWordAnalysisRating(getSource: () => WordAnalysisRatingSource | null) {
  const { t } = useI18n()
  const { analysis: repository } = useRepos()
  const toast = useToast()

  const status = ref<WordAnalysisRatingStatus>('loading')
  const vote = ref<WordAnalysisVote | null>(null)
  const reason = ref<WordAnalysisFeedbackReason | null>(null)
  const isSaving = ref(false)
  const isReasonsOpen = ref(false)
  const target = shallowRef<WordAnalysisFeedbackTarget>()
  let lookup: AbortController | undefined

  const sourceKey = computed(() => {
    const source = getSource()

    if (!source)
      return null

    return JSON.stringify([
      source.userId,
      source.word,
      source.language,
      source.targetLanguage,
      serializeWordAnalysis(source.analysis),
    ])
  })

  watch(sourceKey, (key) => {
    if (!key) {
      resetState()

      return
    }

    void loadVote()
  }, { immediate: true })

  function resetState() {
    lookup?.abort()
    lookup = undefined
    status.value = 'loading'
    isReasonsOpen.value = false
    target.value = undefined
    vote.value = null
    reason.value = null
  }

  function applyVoteState(state: WordAnalysisFeedbackState) {
    status.value = state.available ? 'ready' : 'unavailable'
    vote.value = state.available ? state.vote : null
    reason.value = state.available && state.vote === 'down' ? state.reason ?? null : null
  }

  async function loadVote() {
    const source = getSource()

    if (!source)
      return

    lookup?.abort()
    const controller = new AbortController()
    lookup = controller
    status.value = 'loading'
    isReasonsOpen.value = false
    target.value = undefined
    vote.value = null
    reason.value = null

    try {
      const result = await repository.getWordAnalysisVote({
        word: source.word,
        language: source.language,
        targetLanguage: source.targetLanguage,
      }, source.analysis, controller.signal)

      if (controller.signal.aborted)
        return

      target.value = result.target
      applyVoteState(result.state)
    }
    catch {
      if (!controller.signal.aborted)
        status.value = 'error'
    }
  }

  function retryIfError() {
    if (status.value === 'error')
      void loadVote()
  }

  function openReasons() {
    if (vote.value === 'down')
      isReasonsOpen.value = true
  }

  function closeReasons() {
    isReasonsOpen.value = false
  }

  async function saveFeedback(submittedTarget: WordAnalysisFeedbackTarget, send: () => Promise<WordAnalysisFeedbackState>) {
    const isCurrentTarget = () => !lookup?.signal.aborted && target.value === submittedTarget
    isSaving.value = true

    try {
      const state = await send()

      if (!isCurrentTarget())
        return false

      applyVoteState(state)

      if (!state.available)
        toast.warn(t('analysis.wordAnalysisVoteUnavailable'))

      return state.available
    }
    catch {
      if (isCurrentTarget())
        toast.error(t('analysis.wordAnalysisVoteError'))

      return false
    }
    finally {
      isSaving.value = false
    }
  }

  async function selectVote(value: WordAnalysisVote) {
    const submittedTarget = target.value

    if (isSaving.value || status.value !== 'ready' || !submittedTarget)
      return false

    const next = vote.value === value ? null : value
    isReasonsOpen.value = next === 'down'

    const saved = await saveFeedback(submittedTarget, () => repository.setWordAnalysisVote(submittedTarget, next))

    if (!saved && target.value === submittedTarget && isReasonsOpen.value)
      isReasonsOpen.value = false

    return saved
  }

  async function selectReason(value: WordAnalysisFeedbackReason | null) {
    const submittedTarget = target.value

    if (isSaving.value || vote.value !== 'down' || !submittedTarget)
      return false

    const saved = await saveFeedback(submittedTarget, () => repository.setWordAnalysisReason(submittedTarget, value))

    if (saved && isReasonsOpen.value)
      isReasonsOpen.value = false

    return saved
  }

  onScopeDispose(() => lookup?.abort())

  return {
    status,
    vote,
    reason,
    isSaving,
    isReasonsOpen,
    retryIfError,
    openReasons,
    closeReasons,
    selectVote,
    selectReason,
  }
}
