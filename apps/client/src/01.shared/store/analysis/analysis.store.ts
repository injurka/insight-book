import type { AnalysisTask } from './page-analysis-tasks'
import type { Book, DictionaryWordSave, LlmAnalysis, UserDictItem } from '~/01.shared/types/models'
import { isValidWordForLanguage, normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { onScopeDispose, ref } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { i18n } from '~/00.plugins/i18n'
import { useTracking } from '~/01.shared/composables/use-tracking'
import { appEventBus } from '~/01.shared/events/app-event-bus'
import { getAuthContext } from '~/01.shared/lib/auth-context'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { useToastStore } from '~/01.shared/store/toast.store'
import { getAnalysisLibraryContext, getAnalysisReaderContext } from './analysis-context'
import { usePageAnalysisQueue } from './page-analysis-queue'
import { usePageTranslations } from './page-translations'

export type { AnalysisTask }

export interface AnalysisSource {
  bookId: number
  language: string
}

export interface WordPopoverData {
  word: string
  pos: string
  transcription: string
  translation: string
  targetRect: DOMRect
  target?: HTMLElement
  isLoading: boolean
  aiData?: LlmAnalysis
  analysisLanguages?: { language: string, targetLanguage: string }
  contextSentence?: string
  contextBookId?: number
  source?: AnalysisSource
  isSaved: boolean
}

export interface AnalysisHistoryItem {
  sentence: string
  analysis: LlmAnalysis
  timestamp: number
}

interface SentenceAnalysisRequest extends AnalysisSource {
  sentence: string
  context?: string
}

export interface SelectionTooltipData {
  text: string
  targetRect: DOMRect
}

export interface GrammarPopoverData {
  pattern: string
  explanation: string
  example: string
  target: HTMLElement
}

export const useAnalysisStore = defineStore('analysis', () => {
  const repos = useRepos()
  const { trackEvent } = useTracking()

  function getReaderBook(): Book | null {
    return getAnalysisReaderContext()?.getCurrentBook() ?? null
  }

  function getLibraryBook(): Book | null {
    return getAnalysisLibraryContext()?.getCurrentBookInfo() ?? null
  }

  function getCurrentBook(): Book | null {
    return getReaderBook() || getLibraryBook()
  }

  // Popovers & Tooltips
  const activeTokenId = ref<string | null>(null)
  const activeLanguage = ref<string | null>(null)
  const hideDictionaryActions = ref(false)
  const wordPopover = ref<WordPopoverData | null>(null)
  const selectionTooltip = ref<SelectionTooltipData | null>(null)
  const grammarPopover = ref<GrammarPopoverData | null>(null)

  // Sidebar Analysis
  const sidebarOpen = ref(false)
  const sidebarAnalysis = ref<LlmAnalysis | null>(null)
  const sidebarSentence = ref<string | null>(null)
  const isAnalyzing = ref(false)
  const analysisHistory = ref<AnalysisHistoryItem[]>([])

  const pageQueue = usePageAnalysisQueue((task, analysis) => {
    if (task.priority === 1 && sidebarSentence.value === task.text) {
      sidebarAnalysis.value = analysis
      isAnalyzing.value = false
    }

    if (task.type === 'sentence') {
      const exists = analysisHistory.value.find(historyItem => historyItem.sentence === task.text)

      if (!exists)
        analysisHistory.value.unshift({ sentence: task.text, analysis, timestamp: Date.now() })
    }
  })

  let wordAbortController: AbortController | null = null
  let manualAnalysisAbortController: AbortController | null = null
  let sidebarRequest: SentenceAnalysisRequest | null = null
  const { hydratePageLocalTranslations, prewarmPageAnalysis, cancelPrewarm } = usePageTranslations(analysisHistory)

  // Dictionary Modal
  const addEditWordModalOpen = ref(false)
  const wordToEdit = ref<Partial<UserDictItem> & { contextSentence?: string, contextBookId?: number } | null>(null)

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

  function getSentenceCachedAnalysis(sentence: string) {
    const existing = analysisHistory.value.find(historyItem => historyItem.sentence.trim().toLowerCase() === sentence.trim().toLowerCase())

    return existing ? existing.analysis : null
  }

  async function requestSentenceAnalysis(
    { bookId, sentence, language, context }: SentenceAnalysisRequest,
    targetLanguage: string,
    signal: AbortSignal,
    refresh: boolean,
  ) {
    if (!refresh) {
      const cached = getSentenceCachedAnalysis(sentence) ?? await repos.analysis.getLocalAnalysis(sentence, language)

      if (cached || signal.aborted)
        return cached
    }

    const analysis = refresh
      ? await repos.analysis.refreshSentenceAnalysis(
          bookId,
          sentence,
          language,
          context,
          signal,
          { targetLanguage },
        )
      : await repos.analysis.analyze(
          bookId,
          sentence,
          language,
          context,
          signal,
          'sentence',
        )

    if (!signal.aborted) {
      trackEvent('ai_analyze', {
        language,
        customLlm: useGlobalSettingsStore().useCustomLlm ? 'yes' : 'no',
      })
    }

    return analysis
  }

  async function performSentenceAnalysis(request: SentenceAnalysisRequest, refresh: boolean) {
    manualAnalysisAbortController?.abort()
    const controller = new AbortController()
    manualAnalysisAbortController = controller
    const { signal } = controller
    const settings = useGlobalSettingsStore()
    const targetLanguage = settings.appLanguage
    isAnalyzing.value = true

    try {
      const analysis = await requestSentenceAnalysis(
        request,
        targetLanguage,
        signal,
        refresh,
      )

      if (analysis && !signal.aborted && settings.appLanguage === targetLanguage) {
        const { sentence } = request
        const historyKey = sentence.trim().toLowerCase()
        sidebarAnalysis.value = analysis
        analysisHistory.value = [
          { sentence, analysis, timestamp: Date.now() },
          ...analysisHistory.value.filter(item => item.sentence.trim().toLowerCase() !== historyKey),
        ]
      }
    }
    catch (err: unknown) {
      const e = err as Error

      if (!signal.aborted && e.name !== 'AbortError') {
        console.error('Manual analyze error:', e)
        useToastStore().error(i18n.global.t(refresh ? 'analysis.sentenceRefreshFailed' : 'analysis.sentenceAnalysisFailed'))
      }
    }
    finally {
      if (manualAnalysisAbortController === controller) {
        manualAnalysisAbortController = null
        isAnalyzing.value = false
      }
    }
  }

  function resolveEffectiveBook(source?: string | AnalysisSource) {
    if (typeof source === 'object')
      return { book: { id: source.bookId, language: source.language }, language: source.language }

    const languageOverride = source

    const currentBook = getCurrentBook()
    const language = languageOverride || activeLanguage.value || currentBook?.language || null

    if (!language)
      return { book: null, language: null }

    const book = currentBook || { id: 0, language }

    return { book, language }
  }

  function getDictionaryEntry(word: string) {
    const dict = getAnalysisReaderContext()?.getCurrentPageDictionary()

    if (!dict)
      return undefined

    return dict[word] || dict[word.toLowerCase()]
  }

  async function handleSentenceAnalysis(sentence: string, context?: string, source?: string | AnalysisSource) {
    const settingsStore = useGlobalSettingsStore()
    const { book: effectiveBook, language: effectiveLanguage } = resolveEffectiveBook(source)

    if (!effectiveBook || !effectiveLanguage || effectiveLanguage === settingsStore.appLanguage)
      return

    sidebarRequest = { bookId: effectiveBook.id, sentence, language: effectiveLanguage, context }
    sidebarSentence.value = sentence
    sidebarOpen.value = true
    sidebarAnalysis.value = null
    await performSentenceAnalysis(sidebarRequest, false)
  }

  function closeSentenceAnalysis() {
    sidebarOpen.value = false
    manualAnalysisAbortController?.abort()
  }

  async function refreshSentenceAnalysis() {
    if (sidebarRequest && sidebarAnalysis.value && !isAnalyzing.value && !useNetworkStore().effectiveOffline)
      await performSentenceAnalysis(sidebarRequest, true)
  }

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
    const isCurrentRequest = () => wordAbortController === controller && targetLanguage === settings.appLanguage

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
      if (err instanceof Error && err.name !== 'AbortError' && wordPopover.value && wordAbortController === controller) {
        if (!wordPopover.value.translation) {
          wordPopover.value.translation = i18n.global.t('analysis.offlineTranslationNotFound')
        }
      }
    }
    finally {
      if (wordPopover.value && wordAbortController === controller)
        wordPopover.value.isLoading = false
    }
  }

  async function fetchAiTranslation(controller = wordAbortController) {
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
    const bookId = getLibraryBook()?.id || getReaderBook()?.id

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

  function escapeInlineText(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function buildAiNotes(aiData?: LlmAnalysis) {
    if (!aiData)
      return { grammarNote: null, vocabularyNote: null }

    const grammarNote = aiData.grammarRules?.length
      ? aiData.grammarRules.map(rule => `<b>${escapeInlineText(rule.pattern || '')}</b> — ${escapeInlineText(rule.explanation || '')}`).join('<br>')
      : null

    const vocabularyNote = aiData.vocabulary?.length
      ? aiData.vocabulary
          .filter(vocabItem => vocabItem && vocabItem.word)
          .map(vocabItem => `<b>${escapeInlineText(vocabItem.word)}</b> (${escapeInlineText(vocabItem.transcription || '')}) — ${escapeInlineText(vocabItem.meaning || '')}`)
          .join('<br>')
      : null

    return { grammarNote, vocabularyNote }
  }

  function buildInitialWordToEdit(wordData: WordPopoverData, bookLanguage: string, localMatch?: UserDictItem) {
    if (localMatch) {
      return {
        ...localMatch,
        contextSentence: wordData.contextSentence,
        contextBookId: wordData.contextBookId,
      }
    }

    const { grammarNote, vocabularyNote } = buildAiNotes(wordData.aiData)

    return {
      word: wordData.word,
      transcription: wordData.transcription,
      translation: wordData.translation,
      grammarNote,
      vocabularyNote,
      language: bookLanguage,
      contextSentence: wordData.contextSentence,
      contextBookId: wordData.contextBookId,
    }
  }

  async function findWordForEditing(word: string, language: string) {
    try {
      return await repos.dictionary.get(word, language)
    }
    catch (error) {
      if (!(error instanceof Error && 'status' in error && error.status === 404))
        throw error
    }
  }

  async function openAddEditWordModal(wordData: WordPopoverData) {
    const language = normalizeLanguageCode(wordData.source?.language || getCurrentBook()?.language) || 'en'
    const settings = useGlobalSettingsStore()
    const targetLanguage = settings.appLanguage
    let existingWord: UserDictItem | undefined

    try {
      existingWord = await findWordForEditing(wordData.word, language)
    }
    catch {
      if (wordPopover.value === wordData)
        useToastStore().error(i18n.global.t('dictionary.loadWordError'))

      return false
    }

    if (wordPopover.value !== wordData || settings.appLanguage !== targetLanguage)
      return false

    wordToEdit.value = buildInitialWordToEdit(wordData, language, existingWord)
    addEditWordModalOpen.value = true

    return true
  }

  async function saveWordToDict(item: DictionaryWordSave) {
    const settingsStore = useGlobalSettingsStore()

    if (item.language === settingsStore.appLanguage) {
      useToastStore().info(i18n.global.t('dictionary.cannotSaveSameLanguage'))

      return
    }

    const form = wordToEdit.value
    const auth = getAuthContext()
    const targetLanguage = settingsStore.appLanguage
    await repos.dictionary.upsert(item)

    if (getAuthContext().userId !== auth.userId || settingsStore.appLanguage !== targetLanguage)
      return

    if (wordToEdit.value === form)
      addEditWordModalOpen.value = false

    if (!item.contextOnly)
      trackEvent('word_saved_to_dict', { language: item.language })

    appEventBus.emit('DICTIONARY:WORD_SAVED', item)
  }

  async function removeFromDict(word: string, language: string) {
    addEditWordModalOpen.value = false

    trackEvent('word_removed_from_dict', { word })

    appEventBus.emit('DICTIONARY:REQUEST_REMOVE_WORD', { word, language })

    if (wordPopover.value && wordPopover.value.word === word)
      wordPopover.value.isSaved = false
  }

  onScopeDispose(registerSessionCleanup(() => {
    pageQueue.cancelPageAnalysis()
    closePopover()
    closeSelectionTooltip()
    manualAnalysisAbortController?.abort()
    manualAnalysisAbortController = null
    sidebarRequest = null
    cancelPrewarm()
    analysisHistory.value = []
    sidebarOpen.value = false
    sidebarAnalysis.value = null
    sidebarSentence.value = null
    isAnalyzing.value = false
    addEditWordModalOpen.value = false
    wordToEdit.value = null
  }))

  return {
    activeTokenId,
    activeLanguage,
    hideDictionaryActions,
    wordPopover,
    selectionTooltip,
    sidebarOpen,
    sidebarAnalysis,
    sidebarSentence,
    isAnalyzing,
    analysisHistory,

    ...pageQueue,

    addEditWordModalOpen,
    wordToEdit,

    grammarPopover,
    openGrammarPopover,
    closeGrammarPopover,
    closePopover,
    closeSelectionTooltip,
    fetchAiTranslation,
    regenerateWordAnalysis,
    handleWordClick,
    lookupStandaloneWord,
    handleSentenceAnalysis,
    closeSentenceAnalysis,
    refreshSentenceAnalysis,
    hydratePageLocalTranslations,
    prewarmPageAnalysis,
    openAddEditWordModal,
    saveWordToDict,
    removeFromDict,
  }
})
