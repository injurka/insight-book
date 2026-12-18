import type { PagePayload } from '~/01.shared/types/models'
import { v4 as uuidv4 } from 'uuid'
import { safeDecodeURIComponent } from '~/01.shared/lib/helpers'

export interface AnalysisTask {
  id: string
  type: 'sentence' | 'word' | 'tts_sentence' | 'tts_word'
  text: string
  context?: string
  priority: number
  status: 'pending' | 'checking_cache' | 'pending_llm' | 'processing' | 'done' | 'error'
}

export function createAnalysisTasks(sentences: string[], words: string[], options: { doSent: boolean, doWords: boolean, doTtsSent: boolean, doTtsWords: boolean }): AnalysisTask[] {
  const tasks: AnalysisTask[] = []
  const groups: [boolean, AnalysisTask['type'], string[]][] = [
    [options.doSent, 'sentence', sentences],
    [options.doWords, 'word', words],
    [options.doTtsSent, 'tts_sentence', sentences],
    [options.doTtsWords, 'tts_word', words],
  ]

  for (const [enabled, type, texts] of groups) {
    if (enabled) {
      for (const text of texts) {
        tasks.push({
          id: uuidv4(),
          type,
          text,
          priority: 0,
          status: 'pending',
        })
      }
    }
  }

  return tasks
}

export function extractPageTexts(currentPage: PagePayload, options: { sentences: boolean, words: boolean, ttsSentences: boolean, ttsWords: boolean }) {
  const sentencesToProcess = new Set<string>()
  const wordsToProcess = new Set<string>()
  const { sentences: doSent, words: doWords, ttsSentences: doTtsSent, ttsWords: doTtsWords } = options

  const extractFromHtml = (html: string) => {
    if (doSent || doTtsSent) {
      const sentRegex = /data-raw-sent="([^"]+)"/g
      let match = sentRegex.exec(html)

      while (match !== null) {
        sentencesToProcess.add(safeDecodeURIComponent(match[1]))
        match = sentRegex.exec(html)
      }
    }

    if (doWords || doTtsWords) {
      const wordRegex = /data-word="([^"]+)"[^>]*?data-pos="([^"]+)"/g
      let match = wordRegex.exec(html)

      while (match !== null) {
        if (match[2] !== 'x')
          wordsToProcess.add(safeDecodeURIComponent(match[1]))

        match = wordRegex.exec(html)
      }
    }
  }

  if (currentPage.type === 'manga' && currentPage.ocrBlocks) {
    currentPage.ocrBlocks.forEach((b) => {
      if (b.html)
        extractFromHtml(b.html)
    })
  }
  else if (currentPage.content) {
    extractFromHtml(currentPage.content)
  }

  const sentences = Array.from(sentencesToProcess).filter(sentence => /[\p{L}\p{N}]/u.test(sentence))
  const words = Array.from(wordsToProcess).filter(word => /[\p{L}\p{N}]/u.test(word))

  return { sentences, words }
}
