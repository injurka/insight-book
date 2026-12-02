import type { AnalysisHistoryItem, ChineseSentenceAnalysis } from '../model'
import { useStoredAnalyzerHistory } from '@injurka/insight-book-analyzer-core'

const STORAGE_KEY = 'insight-book:plugin-chinese-analyzer:history-v1'

export function useAnalyzerHistory() {
  const { historyItems, upsertHistoryItem, removeHistoryItem, clearHistory } = useStoredAnalyzerHistory<AnalysisHistoryItem>({
    storageKey: STORAGE_KEY,
  })

  function saveToHistory(query: string, analysis: ChineseSentenceAnalysis): void {
    const cleanHanzi = analysis.sentence.hanzi.trim()
    const cleanQuery = query.trim()

    upsertHistoryItem({
      id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now(),
      query: cleanQuery,
      hanzi: cleanHanzi,
      pinyin: analysis.sentence.pinyin,
      translation: analysis.sentence.translation,
      hskLevel: analysis.sentence.hskLevel,
      analysis,
    }, item => item.hanzi !== cleanHanzi && item.query !== cleanQuery)
  }

  return {
    historyItems,
    saveToHistory,
    removeHistoryItem,
    clearHistory,
  }
}
