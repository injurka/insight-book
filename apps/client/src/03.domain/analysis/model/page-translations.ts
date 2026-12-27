import type { Ref } from 'vue'
import type { AnalysisHistoryItem } from './types'
import type { Book, LlmAnalysis, PagePayload } from '~/01.shared/types/models'
import { isValidWordForLanguage } from '@injurka/insight-book-language-utils'
import { useNetworkStore } from '~/03.domain/network'
import { useRepos } from '~/03.domain/repositories'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { extractPageTexts } from './page-analysis-tasks'

export function usePageTranslations(analysisHistory: Ref<AnalysisHistoryItem[]>) {
  const repos = useRepos()
  let revision = 0
  let prewarmAbortController: AbortController | null = null
  const PREWARM_CHUNK_SIZE = 200

  function shouldSkipPrewarm(book: Book): boolean {
    const settingsStore = useGlobalSettingsStore()
    const networkStore = useNetworkStore()

    return book.language === settingsStore.appLanguage || networkStore.effectiveOffline
  }

  function extractPrewarmWords(page: PagePayload): string[] {
    const { words } = extractPageTexts(page, {
      sentences: false,
      words: true,
      ttsSentences: false,
      ttsWords: false,
    })

    return words
  }

  async function collectMissingWordAnalyses(words: string[], book: Book): Promise<string[]> {
    const validWords = words.filter(w => isValidWordForLanguage(w, book.language))
    const cached = await repos.analysis.getLocalAnalyses(validWords, book.language)

    return validWords.filter(word => !cached.has(word))
  }

  async function hydrateMissingWordAnalyses(book: Book, words: string[], signal: AbortSignal): Promise<void> {
    for (let i = 0; i < words.length; i += PREWARM_CHUNK_SIZE) {
      if (signal.aborted)
        return

      const chunk = words.slice(i, i + PREWARM_CHUNK_SIZE)
      const res = await repos.analysis.checkCache(
        book.id,
        chunk.map(text => ({ text, type: 'word' as const })),
        book.language,
        signal,
      )

      for (const item of res.results) {
        if (signal.aborted)
          return

        await repos.analysis.saveLocalAnalysis(item.sentence, item.analysis, book.language)
      }
    }
  }

  function getUnhydratedPageSentences(page: PagePayload): string[] {
    const { sentences } = extractPageTexts(page, {
      sentences: true,
      words: false,
      ttsSentences: false,
      ttsWords: false,
    })

    if (sentences.length === 0)
      return []

    const existing = new Set(analysisHistory.value.map(item => item.sentence))

    return sentences.filter(sentence => !existing.has(sentence))
  }

  function mergeHydratedAnalyses(localMap: Map<string, LlmAnalysis>) {
    const existing = new Set(analysisHistory.value.map(item => item.sentence))
    const now = Date.now()
    const additions: AnalysisHistoryItem[] = []

    for (const [sentence, analysis] of localMap) {
      if (!existing.has(sentence))
        additions.push({ sentence, analysis, timestamp: now })
    }

    if (additions.length > 0)
      analysisHistory.value = [...additions, ...analysisHistory.value]
  }

  function isHydrationStale(targetLanguage: string, signal?: AbortSignal): boolean {
    return Boolean(signal?.aborted) || useGlobalSettingsStore().appLanguage !== targetLanguage
  }

  /**
   * Быстрая локальная гидратация переводов предложений страницы из L1 RAM / IndexedDB
   * в `analysisHistory` до рендера, чтобы параллельный режим сразу показывал
   * уже сохранённые переводы без скачков верстки и задержки автоанализа.
   */
  async function hydratePageLocalTranslations(book: Book, page: PagePayload, signal?: AbortSignal) {
    const request = revision
    const targetLanguage = useGlobalSettingsStore().appLanguage

    if (book.language === targetLanguage || isHydrationStale(targetLanguage, signal))
      return

    const missingSentences = getUnhydratedPageSentences(page)

    if (missingSentences.length === 0)
      return

    try {
      const localMap = await repos.analysis.getLocalAnalyses(missingSentences, book.language)

      if (request === revision && localMap.size > 0 && !isHydrationStale(targetLanguage, signal))
        mergeHydratedAnalyses(localMap)
    }
    catch (e) {
      if ((e as Error).name !== 'AbortError')
        console.warn('[Analysis] Local page translations hydration failed:', e)
    }
  }

  /**
   * Преворм кеша слов страницы: спрашиваем у сервера готовые анализы
   * (только хиты, без LLM-запросов) и прогреваем локальный кэш
   * (L1 RAM + IndexedDB), чтобы клики по словам мгновенно получали aiData.
   * Fire-and-forget: не блокирует загрузку страницы, ошибки не всплывают.
   */
  async function prewarmPageAnalysis(book: Book, page: PagePayload) {
    if (shouldSkipPrewarm(book))
      return

    const words = extractPrewarmWords(page)

    if (words.length === 0)
      return

    prewarmAbortController?.abort()
    const controller = new AbortController()
    prewarmAbortController = controller

    try {
      const missingWords = await collectMissingWordAnalyses(words, book)

      if (missingWords.length === 0)
        return

      await hydrateMissingWordAnalyses(book, missingWords, controller.signal)
    }
    catch (e) {
      const err = e as Error

      if (err.name !== 'AbortError')
        console.warn('[Analysis] Page cache prewarm failed:', e)
    }
  }

  function cancelPrewarm() {
    revision++
    prewarmAbortController?.abort()
    prewarmAbortController = null
  }

  return { hydratePageLocalTranslations, prewarmPageAnalysis, cancelPrewarm }
}
