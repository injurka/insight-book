import type { Ref } from 'vue'
import type { AnalysisContext } from './analysis-source'
import type { WordPopoverData } from './types'
import type { Book, LlmAnalysis } from '~/01.shared/types/models'
import { isValidWordForLanguage } from '@injurka/insight-book-language-utils'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { i18n } from '~/01.shared/locales/i18n'
import { useRepos } from '~/03.domain/repositories'
import { useGlobalSettingsStore } from '~/03.domain/settings'

export function useWordTranslation({ resolveEffectiveBook, getCurrentBook }: AnalysisContext, wordPopover: Ref<WordPopoverData | null>, currentRequest: () => AbortController | null) {
  const repos = useRepos()
  const { trackEvent } = useTracking()

  function getAiTranscription(analysis: LlmAnalysis, word: string) {
    const vocabMatch = analysis.vocabulary?.find(item => item?.word && (item.word.includes(word) || word.includes(item.word)))

    return analysis.transcription || vocabMatch?.transcription || ''
  }

  function applyAiAnalysisData(analysisData: LlmAnalysis, languages: WordPopoverData['analysisLanguages'], replacePrevious = false) {
    const popover = wordPopover.value

    if (!popover)
      return

    const previous = replacePrevious ? popover.aiData : undefined
    popover.aiData = analysisData
    popover.analysisLanguages = languages
    const replaceableTranslations = ['', previous?.translation, i18n.global.t('analysis.wordNotFoundInDict')]

    if (replacePrevious)
      replaceableTranslations.push(i18n.global.t('analysis.offlineTranslationNotFound'))

    if (replaceableTranslations.includes(popover.translation))
      popover.translation = analysisData.translation

    if (!popover.transcription || (previous && popover.transcription === getAiTranscription(previous, popover.word)))
      popover.transcription = getAiTranscription(analysisData, popover.word)
  }

  async function regenerateWordAnalysis() {
    const popover = wordPopover.value
    const { book } = resolveEffectiveBook(popover?.source)

    if (!popover || !book || popover.isLoading)
      return false

    const settings = useGlobalSettingsStore()
    const targetLanguage = settings.appLanguage
    const analysis = await repos.analysis.regenerateWordAnalysis(popover.word, book.language, targetLanguage)

    if (wordPopover.value === popover && settings.appLanguage === targetLanguage)
      applyAiAnalysisData(analysis, { language: book.language, targetLanguage }, true)

    return true
  }

  async function checkAndApplyCachedTranslation(word: string): Promise<boolean> {
    const popover = wordPopover.value
    const language = popover?.source?.language || getCurrentBook()?.language
    const settings = useGlobalSettingsStore()
    const targetLanguage = settings.appLanguage

    const cached = await repos.analysis.getLocalAnalysis(word, language)

    if (popover !== wordPopover.value)
      return true

    if (cached && popover && targetLanguage === settings.appLanguage) {
      applyAiAnalysisData(cached, language ? { language, targetLanguage } : undefined)
      popover.isLoading = false

      return true
    }

    return false
  }

  async function performAiTranslation(
    currentBook: Pick<Book, 'id' | 'language'>,
    word: string,
    controller: AbortController,
    context?: string,
  ) {
    const settings = useGlobalSettingsStore()
    const targetLanguage = settings.appLanguage
    const isCurrentRequest = () => currentRequest() === controller && targetLanguage === settings.appLanguage

    try {
      const res = await repos.analysis.analyze(
        currentBook.id,
        word,
        currentBook.language,
        context,
        controller.signal,
        'word',
      )

      if (isCurrentRequest())
        applyAiAnalysisData(res, { language: currentBook.language, targetLanguage })
    }
    catch (err: unknown) {
      if (err instanceof Error && err.name !== 'AbortError' && wordPopover.value && currentRequest() === controller) {
        if (!wordPopover.value.translation) {
          wordPopover.value.translation = i18n.global.t('analysis.offlineTranslationNotFound')
        }
      }
    }
    finally {
      if (wordPopover.value && currentRequest() === controller)
        wordPopover.value.isLoading = false
    }
  }

  async function fetchAiTranslation(controller = currentRequest()) {
    const popover = wordPopover.value

    if (!controller || !popover || popover.aiData)
      return

    const { word, source, contextSentence } = popover
    const { book: currentBook } = resolveEffectiveBook(source)

    if (!currentBook)
      return

    // Слово не из языка книги: AI-анализ не запрашиваем вовсе — попап не ждёт ответа сервера.
    // Латиница разрешена (бренды/сленг в книгах не на латинице — пользователь кликнул осознанно)
    if (!isValidWordForLanguage(word, currentBook.language, { allowLatinFallback: true })) {
      popover.isLoading = false
      popover.translation ||= i18n.global.t('analysis.wordNotInLanguage')

      return
    }

    if (await checkAndApplyCachedTranslation(word))
      return

    popover.isLoading = true
    trackEvent('ai_translation_requested', { word })

    await performAiTranslation(
      currentBook,
      word,
      controller,
      source && contextSentence,
    )
  }

  return { fetchAiTranslation, regenerateWordAnalysis }
}
