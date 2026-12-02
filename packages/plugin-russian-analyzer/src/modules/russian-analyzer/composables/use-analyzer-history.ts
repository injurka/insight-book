import type { AnalysisHistoryItem, RussianSentenceAnalysis } from '../model'
import { useStoredAnalyzerHistory } from '@injurka/insight-book-analyzer-core'

const STORAGE_KEY = 'insight-book:plugin-russian-analyzer:history-v1'

export function useAnalyzerHistory() {
  const { historyItems, upsertHistoryItem, removeHistoryItem, clearHistory } = useStoredAnalyzerHistory<AnalysisHistoryItem>({
    storageKey: STORAGE_KEY,
  })

  function saveToHistory(query: string, analysis: RussianSentenceAnalysis, interfaceLanguage: string): void {
    const cleanText = analysis.sentence.plainText.trim()
    const cleanQuery = query.trim()

    upsertHistoryItem({
      id: `ru_hist_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now(),
      interfaceLanguage,
      query: cleanQuery,
      plainText: cleanText,
      stressedText: analysis.sentence.stressedText,
      translation: analysis.sentence.translation,
      cefrLevel: analysis.sentence.cefrLevel,
      analysis,
    }, item => item.interfaceLanguage !== interfaceLanguage || (item.plainText !== cleanText && item.query !== cleanQuery))
  }

  return {
    historyItems,
    saveToHistory,
    removeHistoryItem,
    clearHistory,
  }
}
