import { createAnalyzerApi } from '@injurka/insight-book-analyzer-core'

const analyzerApi = createAnalyzerApi({
  pluginId: 'russian-analyzer',
  defaultAction: 'russian_sentence_deep_analyze',
})

export const {
  setLocalPluginApi,
  getPluginApi,
  requestLlmGenerate,
  requestSpeechToText,
} = analyzerApi

export async function requestTtsAudio(text: string, voice = 'default'): Promise<string | null> {
  try {
    return await analyzerApi.requestTtsAudio(text, undefined, voice)
  }
  catch {
    return null
  }
}
