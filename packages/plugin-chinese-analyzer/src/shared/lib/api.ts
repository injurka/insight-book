import { createAnalyzerApi } from '@injurka/insight-book-analyzer-core'

const analyzerApi = createAnalyzerApi({
  pluginId: 'chinese-analyzer',
  defaultAction: 'chinese_sentence_deep_analyze',
})

export const {
  setLocalPluginApi,
  getPluginApi,
  requestLlmGenerate,
  requestSpeechToText,
  requestCachedTtsAudio,
  requestTtsAudio,
} = analyzerApi

export interface CachedChineseEntry {
  source: 'dictionary' | 'reader'
  translation: string
  transcription: string
}

export async function requestCachedChineseEntry(text: string, targetLanguage: string, signal: AbortSignal): Promise<CachedChineseEntry | null> {
  const response = await getPluginApi()?.request<{ entry: CachedChineseEntry | null }>('/api/dictionary/cached-chinese-entry', {
    method: 'POST',
    body: { text, targetLanguage },
    signal,
    silentErrors: true,
  })

  return response?.entry ?? null
}
