import { onScopeDispose } from 'vue'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useAnalysisSource } from './analysis-source'
import { useAnalysisDictionary } from './use-analysis-dictionary'
import { useSentenceAnalysis } from './use-sentence-analysis'
import { useWordAnalysis } from './use-word-analysis'

export type { AnalysisTask } from './page-analysis-tasks'
export type {
  AnalysisHistoryItem,
  AnalysisSource,
  GrammarPopoverData,
  SelectionTooltipData,
  WordPopoverData,
} from './types'

export const useAnalysisStore = defineStore('analysis', () => {
  const source = useAnalysisSource()
  const words = useWordAnalysis(source)
  const sentences = useSentenceAnalysis(source)
  const dictionary = useAnalysisDictionary(source, words.wordPopover)

  function reset() {
    sentences.cancelPageAnalysis()
    sentences.clearHistory()
    words.closePopover()
    words.closeSelectionTooltip()
    words.hideDictionaryActions.value = false
    dictionary.addEditWordModalOpen.value = false
    dictionary.wordToEdit.value = null
    source.activeLanguage.value = null
  }

  onScopeDispose(registerSessionCleanup(reset))
  onScopeDispose(reset)

  return { activeLanguage: source.activeLanguage, ...words, ...sentences, ...dictionary }
})
