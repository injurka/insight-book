import type { Ref } from 'vue'
import type { Book } from '~/01.shared/types/models'
import { ref, watch } from 'vue'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { useAnalysisStore } from '~/03.domain/analysis'
import { useNetworkStore } from '~/03.domain/network'
import { useReadingStore } from '~/03.domain/reading'
import { useGlobalSettingsStore } from '~/03.domain/settings'

export function useReaderAnalysis(mangaOcrState: Ref<string>) {
  const { currentBook, currentPage } = storeToRefs(useReadingStore())
  const { trackEvent } = useTracking()
  const pendingAutoTranslatePageNum = ref<number | null>(null)
  let autoAnalysisTimer: ReturnType<typeof setTimeout> | null = null

  watch(() => useGlobalSettingsStore().parallelViewMode, (mode) => {
    trackEvent('parallel_view_toggled', { mode })

    if (mode !== 'none' && currentBook.value && currentPage.value) {
      const analysis = useAnalysisStore()
      void analysis.hydratePageLocalTranslations(currentBook.value, currentPage.value)

      if (currentPage.value.type === 'manga' && mangaOcrState.value === 'ready' && !analysis.isAutoPageAnalysisActive)
        triggerAutoAnalysis()
    }
  })

  function updateMangaAnalysis(analysisStore: ReturnType<typeof useAnalysisStore>) {
    if (analysisStore.isAutoPageAnalysisActive)
      analysisStore.cancelPageAnalysis()

    if (mangaOcrState.value === 'ready')
      triggerAutoAnalysis()
  }

  watch(() => useGlobalSettingsStore().autoAnalyzePage, (isActive) => {
    const analysisStore = useAnalysisStore()

    if (currentPage.value?.type === 'manga') {
      updateMangaAnalysis(analysisStore)

      return
    }

    if (isActive) {
      if (currentPage.value && !analysisStore.isManualPageAnalysisActive && !analysisStore.isAutoPageAnalysisActive) {
        const settingsStore = useGlobalSettingsStore()
        analysisStore.analyzeWholePage({
          sentences: settingsStore.autoAnalyzeSentences,
          words: settingsStore.autoAnalyzeWords,
          ttsSentences: settingsStore.autoAnalyzeTtsSentences,
          ttsWords: settingsStore.autoAnalyzeTtsWords,
        }, true)
      }
    }
    else {
      if (autoAnalysisTimer) {
        clearTimeout(autoAnalysisTimer)
        autoAnalysisTimer = null
      }

      pendingAutoTranslatePageNum.value = null

      if (analysisStore.isAutoPageAnalysisActive)
        analysisStore.cancelPageAnalysis()
    }
  })

  function shouldMarkPendingAutoTranslate(settingsStore: ReturnType<typeof useGlobalSettingsStore>, book: Book | null, pageNum: number | undefined): pageNum is number {
    return settingsStore.autoAnalyzeSentences
      && !!book
      && book.language !== settingsStore.appLanguage
      && pageNum != null
      && !useNetworkStore().effectiveOffline
  }

  function analyzePage(settingsStore: ReturnType<typeof useGlobalSettingsStore>, analysisStore: ReturnType<typeof useAnalysisStore>, parallel: boolean) {
    const auto = settingsStore.autoAnalyzePage
    void analysisStore.analyzeWholePage({
      sentences: parallel || (auto && settingsStore.autoAnalyzeSentences),
      words: auto && settingsStore.autoAnalyzeWords,
      ttsSentences: auto && settingsStore.autoAnalyzeTtsSentences,
      ttsWords: auto && settingsStore.autoAnalyzeTtsWords,
    }, true)
  }

  function triggerAutoAnalysis() {
    const settingsStore = useGlobalSettingsStore()
    const analysisStore = useAnalysisStore()

    if (autoAnalysisTimer) {
      clearTimeout(autoAnalysisTimer)
      autoAnalysisTimer = null
    }

    pendingAutoTranslatePageNum.value = null

    const parallelManga = () => currentPage.value?.type === 'manga'
      && currentBook.value?.language !== settingsStore.appLanguage
      && settingsStore.parallelViewMode !== 'none'

    if ((!settingsStore.autoAnalyzePage && !parallelManga()) || analysisStore.isManualPageAnalysisActive)
      return

    const scheduledBook = currentBook.value
    const scheduledBookId = scheduledBook?.id
    const scheduledPageNum = currentPage.value?.pageNum
    const isStale = () => currentBook.value?.id !== scheduledBookId || currentPage.value?.pageNum !== scheduledPageNum

    if (shouldMarkPendingAutoTranslate(settingsStore, scheduledBook, scheduledPageNum))
      pendingAutoTranslatePageNum.value = scheduledPageNum

    autoAnalysisTimer = setTimeout(() => {
      autoAnalysisTimer = null
      pendingAutoTranslatePageNum.value = null

      if (
        (!settingsStore.autoAnalyzePage && !parallelManga())
        || analysisStore.isManualPageAnalysisActive
        || (currentPage.value?.type === 'manga' && useNetworkStore().effectiveOffline)
        || isStale()
      ) {
        return
      }

      analyzePage(settingsStore, analysisStore, parallelManga())
    }, parallelManga() ? 0 : 1000)
  }

  function resetAnalysisState() {
    const analysisStore = useAnalysisStore()

    if (autoAnalysisTimer) {
      clearTimeout(autoAnalysisTimer)
      autoAnalysisTimer = null
    }

    pendingAutoTranslatePageNum.value = null
    analysisStore.cancelPageAnalysis()
    analysisStore.closePopover()
    analysisStore.closeSelectionTooltip()

    if (analysisStore.grammarPopover)
      analysisStore.closeGrammarPopover()

    analysisStore.closeSentenceAnalysis()
  }

  return { triggerAutoAnalysis, resetAnalysisState, pendingAutoTranslatePageNum }
}
