import { useAnalyzerVoice as useSharedAnalyzerVoice } from '@injurka/insight-book-analyzer-core'
import { requestSpeechToText } from '../../../shared/lib/api'

export type { VoiceErrorKey } from '@injurka/insight-book-analyzer-core'

export function useAnalyzerVoice() {
  return useSharedAnalyzerVoice(requestSpeechToText)
}
