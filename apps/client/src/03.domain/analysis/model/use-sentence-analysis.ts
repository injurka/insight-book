import type { AnalysisContext } from './analysis-source'
import type { AnalysisHistoryItem, AnalysisSource, SentenceAnalysisRequest } from './types'
import type { LlmAnalysis } from '~/01.shared/types/models'
import { ref } from 'vue'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { i18n } from '~/01.shared/locales/i18n'
import { useToastStore } from '~/01.shared/notifications/toast.store'
import { useNetworkStore } from '~/03.domain/network'
import { useRepos } from '~/03.domain/repositories'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { usePageAnalysisQueue } from './page-analysis-queue'
import { usePageTranslations } from './page-translations'

export function useSentenceAnalysis({ resolveEffectiveBook }: AnalysisContext) {
  const repos = useRepos()
  const { trackEvent } = useTracking()

  const sidebarOpen = ref(false)
  const sidebarAnalysis = ref<LlmAnalysis | null>(null)
  const sidebarSentence = ref<string | null>(null)
  const isAnalyzing = ref(false)
  const analysisHistory = ref<AnalysisHistoryItem[]>([])

  const pageQueue = usePageAnalysisQueue((task, analysis) => {
    if (task.priority === 1 && sidebarSentence.value === task.text) {
      sidebarAnalysis.value = analysis
      isAnalyzing.value = false
    }

    if (task.type === 'sentence') {
      const exists = analysisHistory.value.find(historyItem => historyItem.sentence === task.text)

      if (!exists)
        analysisHistory.value.unshift({ sentence: task.text, analysis, timestamp: Date.now() })
    }
  })

  let manualAnalysisAbortController: AbortController | null = null
  let sidebarRequest: SentenceAnalysisRequest | null = null
  const { hydratePageLocalTranslations, prewarmPageAnalysis, cancelPrewarm } = usePageTranslations(analysisHistory)

  function getSentenceCachedAnalysis(sentence: string) {
    const existing = analysisHistory.value.find(historyItem => historyItem.sentence.trim().toLowerCase() === sentence.trim().toLowerCase())

    return existing ? existing.analysis : null
  }

  async function requestSentenceAnalysis(
    { bookId, sentence, language, context }: SentenceAnalysisRequest,
    targetLanguage: string,
    signal: AbortSignal,
    refresh: boolean,
  ) {
    if (!refresh) {
      const cached = getSentenceCachedAnalysis(sentence) ?? await repos.analysis.getLocalAnalysis(sentence, language)

      if (cached || signal.aborted)
        return cached
    }

    const analysis = refresh
      ? await repos.analysis.refreshSentenceAnalysis(
          bookId,
          sentence,
          language,
          context,
          signal,
          { targetLanguage },
        )
      : await repos.analysis.analyze(
          bookId,
          sentence,
          language,
          context,
          signal,
          'sentence',
        )

    if (!signal.aborted) {
      trackEvent('ai_analyze', {
        language,
        customLlm: useGlobalSettingsStore().useCustomLlm ? 'yes' : 'no',
      })
    }

    return analysis
  }

  async function performSentenceAnalysis(request: SentenceAnalysisRequest, refresh: boolean) {
    manualAnalysisAbortController?.abort()
    const controller = new AbortController()
    manualAnalysisAbortController = controller
    const { signal } = controller
    const settings = useGlobalSettingsStore()
    const targetLanguage = settings.appLanguage
    isAnalyzing.value = true

    try {
      const analysis = await requestSentenceAnalysis(
        request,
        targetLanguage,
        signal,
        refresh,
      )

      if (analysis && !signal.aborted && settings.appLanguage === targetLanguage) {
        const { sentence } = request
        const historyKey = sentence.trim().toLowerCase()
        sidebarAnalysis.value = analysis
        analysisHistory.value = [
          { sentence, analysis, timestamp: Date.now() },
          ...analysisHistory.value.filter(item => item.sentence.trim().toLowerCase() !== historyKey),
        ]
      }
    }
    catch (err: unknown) {
      const e = err as Error

      if (!signal.aborted && e.name !== 'AbortError') {
        console.error('Manual analyze error:', e)
        useToastStore().error(i18n.global.t(refresh ? 'analysis.sentenceRefreshFailed' : 'analysis.sentenceAnalysisFailed'))
      }
    }
    finally {
      if (manualAnalysisAbortController === controller) {
        manualAnalysisAbortController = null
        isAnalyzing.value = false
      }
    }
  }

  async function handleSentenceAnalysis(sentence: string, context?: string, source?: string | AnalysisSource) {
    const settingsStore = useGlobalSettingsStore()
    const { book: effectiveBook, language: effectiveLanguage } = resolveEffectiveBook(source)

    if (!effectiveBook || !effectiveLanguage || effectiveLanguage === settingsStore.appLanguage)
      return

    sidebarRequest = { bookId: effectiveBook.id, sentence, language: effectiveLanguage, context }
    sidebarSentence.value = sentence
    sidebarOpen.value = true
    sidebarAnalysis.value = null
    await performSentenceAnalysis(sidebarRequest, false)
  }

  function closeSentenceAnalysis() {
    sidebarOpen.value = false
    manualAnalysisAbortController?.abort()
  }

  async function refreshSentenceAnalysis() {
    if (sidebarRequest && sidebarAnalysis.value && !isAnalyzing.value && !useNetworkStore().effectiveOffline)
      await performSentenceAnalysis(sidebarRequest, true)
  }

  function clearHistory() {
    closeSentenceAnalysis()
    manualAnalysisAbortController = null
    sidebarRequest = null
    cancelPrewarm()
    analysisHistory.value = []
    sidebarAnalysis.value = null
    sidebarSentence.value = null
    isAnalyzing.value = false
  }

  return {
    ...pageQueue,
    sidebarOpen,
    sidebarAnalysis,
    sidebarSentence,
    isAnalyzing,
    analysisHistory,
    handleSentenceAnalysis,
    closeSentenceAnalysis,
    refreshSentenceAnalysis,
    hydratePageLocalTranslations,
    prewarmPageAnalysis,
    clearHistory,
  }
}
