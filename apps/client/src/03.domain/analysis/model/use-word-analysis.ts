import type { AnalysisContext } from './analysis-source'
import type { AnalysisSource, GrammarPopoverData, SelectionTooltipData, WordPopoverData } from './types'
import { ref } from 'vue'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { getAuthContext } from '~/01.shared/lib/auth-context'
import { useNetworkStore } from '~/03.domain/network'
import { useRepos } from '~/03.domain/repositories'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { useWordTranslation } from './use-word-translation'

export function useWordAnalysis(sourceContext: AnalysisContext) {
  const { getCurrentBook, resolveEffectiveBook, getDictionaryEntry } = sourceContext
  const repos = useRepos()
  const { trackEvent } = useTracking()

  const activeTokenId = ref<string | null>(null)
  const hideDictionaryActions = ref(false)
  const wordPopover = ref<WordPopoverData | null>(null)
  const selectionTooltip = ref<SelectionTooltipData | null>(null)
  const grammarPopover = ref<GrammarPopoverData | null>(null)

  let wordAbortController: AbortController | null = null
  const { fetchAiTranslation, regenerateWordAnalysis } = useWordTranslation(sourceContext, wordPopover, () => wordAbortController)

  function closePopover() {
    if (wordAbortController) {
      wordAbortController.abort()
      wordAbortController = null
    }

    wordPopover.value = null
    activeTokenId.value = null
    grammarPopover.value = null
  }

  function closeSelectionTooltip() {
    selectionTooltip.value = null
  }

  function openGrammarPopover(
    pattern: string,
    explanation: string,
    example: string,
    target: HTMLElement,
  ) {
    closePopover()
    closeSelectionTooltip()
    grammarPopover.value = {
      pattern,
      explanation,
      example,
      target,
    }
  }

  function closeGrammarPopover() {
    grammarPopover.value = null
  }

  function prepareWordPopover(
    word: string,
    pos: string,
    targetRect: DOMRect,
    target: HTMLElement,
    contextSentence: string | undefined,
    bookId: number,
    entry: { isUserDict?: boolean, transcription?: string, translation?: string } | undefined,
    source?: AnalysisSource,
  ) {
    wordPopover.value = {
      word,
      pos: pos === 'unknown' ? '' : pos,
      targetRect,
      target,
      contextSentence,
      contextBookId: bookId,
      source,
      isSaved: !!entry?.isUserDict,
      transcription: entry?.transcription || '',
      translation: entry?.translation || '',
      isLoading: true,
    }
  }

  async function handleWordClick(
    word: string,
    pos: string,
    sentenceId: number,
    tokenIndex: number,
    target: HTMLElement,
    contextSentence?: string,
    source?: string | AnalysisSource,
  ) {
    const settingsStore = useGlobalSettingsStore()
    const { book: effectiveBook, language: effectiveLanguage } = resolveEffectiveBook(source)

    if (!effectiveBook || !effectiveLanguage || effectiveLanguage === settingsStore.appLanguage)
      return

    closeSelectionTooltip()
    activeTokenId.value = `${sentenceId}-${tokenIndex}`

    const explicitSource = typeof source === 'object' ? source : undefined
    const entry = explicitSource ? undefined : getDictionaryEntry(word)

    wordAbortController?.abort()
    const controller = new AbortController()
    wordAbortController = controller

    prepareWordPopover(
      word,
      pos,
      target.getBoundingClientRect(),
      target,
      contextSentence,
      effectiveBook.id,
      entry,
      explicitSource,
    )

    await Promise.all([
      entry?.isUserDict
        ? undefined
        : lookupMissingPageEntry(
            effectiveBook.id,
            word,
            effectiveLanguage,
            explicitSource,
            controller,
          ),
      fetchAiTranslation(controller),
    ])
  }

  function lookupMissingPageEntry(
    bookId: number,
    word: string,
    language: string,
    source: AnalysisSource | undefined,
    controller: AbortController,
  ) {
    if (source || !bookId) {
      return lookupWordInDictionary(
        0,
        word,
        controller,
        language,
      )
    }

    const auth = getAuthContext()

    if ((auth.userId !== null || auth.isSingleMode) && !useNetworkStore().effectiveOffline)
      return lookupWordInDictionary(bookId, word, controller)
  }

  async function lookupWordInDictionary(
    bookId: number,
    word: string,
    controller: AbortController,
    language?: string,
  ) {
    const settings = useGlobalSettingsStore()
    const targetLanguage = settings.appLanguage

    try {
      trackEvent('ai_word_lookup', { word })
      const result = language
        ? await repos.analysis.lookupWord(
            bookId,
            word,
            controller.signal,
            language,
          )
        : await repos.analysis.lookupWord(bookId, word, controller.signal)

      if (wordAbortController === controller && wordPopover.value && settings.appLanguage === targetLanguage) {
        wordPopover.value.transcription = result.transcription || wordPopover.value.transcription
        wordPopover.value.translation = result.translation || wordPopover.value.translation
        wordPopover.value.isSaved = !!result.isUserDict
      }
    }
    catch {
      // The AI lookup also handles words absent from the dictionary.
    }
  }

  async function lookupStandaloneWord(word: string, pos: string, target: HTMLElement) {
    const bookId = getCurrentBook()?.id

    if (!bookId)
      return

    closeSelectionTooltip()
    const targetRect = target.getBoundingClientRect()

    wordAbortController?.abort()
    const controller = new AbortController()
    wordAbortController = controller

    prepareWordPopover(
      word,
      pos,
      targetRect,
      target,
      undefined,
      bookId,
      undefined,
    )

    await lookupWordInDictionary(bookId, word, controller)

    if (wordAbortController === controller)
      await fetchAiTranslation(controller)
  }

  return {
    activeTokenId,
    hideDictionaryActions,
    wordPopover,
    selectionTooltip,
    grammarPopover,
    openGrammarPopover,
    closeGrammarPopover,
    closePopover,
    closeSelectionTooltip,
    fetchAiTranslation,
    regenerateWordAnalysis,
    handleWordClick,
    lookupStandaloneWord,
  }
}
