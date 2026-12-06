import type { Book, LlmAnalysis, PagePayload, UserDictItem } from '~/01.shared/types/models'
import { isValidWordForLanguage, normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { v4 as uuidv4 } from 'uuid'
import { computed, onScopeDispose, ref } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { i18n } from '~/00.plugins/i18n'
import { useTracking } from '~/01.shared/composables/use-tracking'
import { buildBookTtsCacheKey, DEFAULT_TTS_VOICE } from '~/01.shared/constants/tts'
import { appEventBus } from '~/01.shared/events/app-event-bus'
import { safeDecodeURIComponent } from '~/01.shared/lib/helpers'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { dictionaryWords } from '~/01.shared/store/dictionary-words.state'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { useToastStore } from '~/01.shared/store/toast.store'
import { getAnalysisLibraryContext, getAnalysisReaderContext } from './analysis-context'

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
  isSaved: boolean
}

export interface AnalysisHistoryItem {
  sentence: string
  analysis: LlmAnalysis
  timestamp: number
}

interface SentenceAnalysisRequest {
  bookId: number
  sentence: string
  language: string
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

export interface AnalysisTask {
  id: string
  type: 'sentence' | 'word' | 'tts_sentence' | 'tts_word'
  text: string
  context?: string
  priority: number
  status: 'pending' | 'checking_cache' | 'pending_llm' | 'processing' | 'done' | 'error'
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

  function getReaderPage(): PagePayload | null {
    return getAnalysisReaderContext()?.getCurrentPage() ?? null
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

  // Whole Page Analysis (Manual vs Auto)
  const isManualPageAnalysisActive = ref(false)
  const isAutoPageAnalysisActive = ref(false)
  const isPageAnalysisFinished = ref(false)
  const isPageAnalysisModalOpen = ref(false)
  const isPageAnalysisSetupModalOpen = ref(false)
  const pageActionOpts = ref({
    sentences: true,
    words: false,
    ttsSentences: false,
    ttsWords: false,
  })

  const pageAnalysisSentencesCurrent = ref(0)
  const pageAnalysisSentencesTotal = ref(0)
  const pageAnalysisWordsCurrent = ref(0)
  const pageAnalysisWordsTotal = ref(0)
  const pageAnalysisTtsCurrent = ref(0)
  const pageAnalysisTtsTotal = ref(0)

  // Smart Queue
  const taskQueue = ref<AnalysisTask[]>([])
  const isQueueProcessing = ref(false)
  const queueTotal = ref(0)
  const queueDone = ref(0)

  const isBackgroundActive = computed(() => taskQueue.value.length > 0 || isQueueProcessing.value)

  let wordAbortController: AbortController | null = null
  let pageAnalysisAbortController: AbortController | null = null
  let manualAnalysisAbortController: AbortController | null = null
  let sidebarRequest: SentenceAnalysisRequest | null = null
  let prewarmAbortController: AbortController | null = null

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

  function clearQueue() {
    taskQueue.value = []
    queueTotal.value = 0
    queueDone.value = 0
  }

  function cancelPageAnalysis() {
    if (pageAnalysisAbortController) {
      pageAnalysisAbortController.abort()
      pageAnalysisAbortController = null
    }

    taskQueue.value = taskQueue.value.filter(t => t.priority !== 0)

    isQueueProcessing.value = false
    isManualPageAnalysisActive.value = false
    isAutoPageAnalysisActive.value = false
    isPageAnalysisFinished.value = false
    isPageAnalysisModalOpen.value = false
    isPageAnalysisSetupModalOpen.value = false

    pageAnalysisSentencesCurrent.value = 0
    pageAnalysisSentencesTotal.value = 0
    pageAnalysisWordsCurrent.value = 0
    pageAnalysisWordsTotal.value = 0
    pageAnalysisTtsCurrent.value = 0
    pageAnalysisTtsTotal.value = 0

    if (taskQueue.value.length === 0)
      clearQueue()
  }

  function closePageAnalysisModal() {
    cancelPageAnalysis()
  }

  function checkPageAnalysisCompletion() {
    if (!isManualPageAnalysisActive.value && !isAutoPageAnalysisActive.value)
      return

    if (
      pageAnalysisSentencesCurrent.value >= pageAnalysisSentencesTotal.value
      && pageAnalysisWordsCurrent.value >= pageAnalysisWordsTotal.value
      && pageAnalysisTtsCurrent.value >= pageAnalysisTtsTotal.value
    ) {
      isPageAnalysisFinished.value = true

      isManualPageAnalysisActive.value = false
      isAutoPageAnalysisActive.value = false
    }
  }

  async function processPhase1(book: Book, signal: AbortSignal) {
    const pendingCacheTasks = taskQueue.value.filter(taskItem => (taskItem.type === 'sentence' || taskItem.type === 'word') && taskItem.status === 'pending')

    if (pendingCacheTasks.length === 0)
      return false

    const currentChunk = pendingCacheTasks.slice(0, 200)
    currentChunk.forEach(taskItem => taskItem.status = 'checking_cache')

    const cacheChecks = await Promise.all(currentChunk.map(async (task) => {
      const cached = await repos.analysis.getLocalAnalysis(task.text, book.language)

      return { task, cached }
    }))

    const missingInLocalCache: AnalysisTask[] = []

    for (const { task, cached } of cacheChecks) {
      if (cached) {
        handleTaskSuccess(task, cached)
        queueDone.value++
        taskQueue.value = taskQueue.value.filter(t => t.id !== task.id)
      }
      else {
        missingInLocalCache.push(task)
      }
    }

    if (missingInLocalCache.length > 0) {
      try {
        const uniqueMap = new Map<string, 'sentence' | 'word'>()
        missingInLocalCache.forEach(t => uniqueMap.set(t.text, t.type === 'sentence' ? 'sentence' : 'word'))
        const itemsToCheck = Array.from(uniqueMap.entries()).map(([text, type]) => ({ text, type }))

        const res = await repos.analysis.checkCache(
          book.id,
          itemsToCheck,
          book.language,
          signal,
        )
        const serverCacheMap = new Map(res.results.map(result => [result.sentence, result.analysis]))

        for (const task of missingInLocalCache) {
          const serverCached = serverCacheMap.get(task.text) as LlmAnalysis

          if (serverCached) {
            await repos.analysis.saveLocalAnalysis(task.text, serverCached, book.language)
            handleTaskSuccess(task, serverCached)
            queueDone.value++
            taskQueue.value = taskQueue.value.filter(t => t.id !== task.id)
          }
          else {
            task.status = 'pending_llm'
          }
        }
      }
      catch (e) {
        const err = e as Error

        if (err.name !== 'AbortError')
          console.warn('Server cache check failed:', e)

        missingInLocalCache.forEach(t => t.status = 'pending_llm')
      }
    }

    if (!signal.aborted)
      checkPageAnalysisCompletion()

    return true
  }

  async function processPhase2(book: Book, signal: AbortSignal) {
    const settingsStore = useGlobalSettingsStore()
    const pendingLlmTasks = taskQueue.value.filter(taskItem => (taskItem.type === 'sentence' || taskItem.type === 'word') && taskItem.status === 'pending_llm')

    if (pendingLlmTasks.length === 0)
      return false

    const usesCustomModel = settingsStore.useCustomLlm
    const batchSize = usesCustomModel ? 1 : 5
    const concurrencyLimit = usesCustomModel ? 1 : 5

    const llmChunk = pendingLlmTasks.slice(0, batchSize * concurrencyLimit)
    llmChunk.forEach(taskItem => taskItem.status = 'processing')

    const batches: AnalysisTask[][] = []

    for (let j = 0; j < llmChunk.length; j += batchSize)
      batches.push(llmChunk.slice(j, j + batchSize))

    let phaseFailed = false

    await Promise.all(batches.map(async (batch) => {
      const itemsToAnalyze = batch.map(t => ({
        id: t.id,
        sentence: t.text,
        context: t.context,
        type: (t.type === 'sentence' ? 'sentence' : 'word') as 'sentence' | 'word',
      }))

      try {
        const res = await repos.analysis.analyzeBatch(
          book.id,
          itemsToAnalyze,
          book.language,
          signal,
        )

        for (const result of res.results) {
          const task = batch.find(it => it.id === result.id)

          if (task) {
            await repos.analysis.saveLocalAnalysis(task.text, result.analysis, book.language)
            handleTaskSuccess(task, result.analysis)
            queueDone.value++
            taskQueue.value = taskQueue.value.filter(t => t.id !== task.id)
          }
        }

        const unresolvedTasks = batch.filter(task => taskQueue.value.some(queuedTask => queuedTask.id === task.id))

        for (const task of unresolvedTasks) {
          handleTaskFailure(task)
          taskQueue.value = taskQueue.value.filter(queuedTask => queuedTask.id !== task.id)
        }
      }
      catch (e) {
        const err = e as Error

        if (err.name !== 'AbortError') {
          console.error('Analyze batch error:', err)
          phaseFailed = true

          for (const task of batch)
            handleTaskFailure(task)
        }

        taskQueue.value = taskQueue.value.filter(t => !batch.some(it => it.id === t.id))
      }
    }))

    // Если LLM недоступен, не ждём тот же таймаут для каждой следующей порции.
    // Завершаем оставшиеся задачи этой страницы как ошибочные за один проход.
    if (phaseFailed && !signal.aborted) {
      const remainingAnalysisTasks = taskQueue.value.filter(task => task.type === 'sentence' || task.type === 'word')

      for (const task of remainingAnalysisTasks)
        handleTaskFailure(task)

      const remainingIds = new Set(remainingAnalysisTasks.map(task => task.id))
      taskQueue.value = taskQueue.value.filter(task => !remainingIds.has(task.id))
    }

    if (!signal.aborted)
      checkPageAnalysisCompletion()

    return true
  }

  async function processPhase3(book: Book, signal: AbortSignal) {
    const settingsStore = useGlobalSettingsStore()
    const ttsTask = taskQueue.value.find(taskItem => taskItem.type.startsWith('tts_') && taskItem.status === 'pending')

    if (!ttsTask)
      return false

    ttsTask.status = 'processing'

    try {
      const voice = settingsStore.ttsVoice || DEFAULT_TTS_VOICE
      const cacheKey = buildBookTtsCacheKey(book.id, voice, ttsTask.text.trim().toLowerCase())
      const cached = await repos.analysis.getLocalTts(cacheKey)

      if (!cached) {
        const res = await repos.analysis.generateTts(
          book.id,
          ttsTask.text,
          voice,
          signal,
        )
        await repos.analysis.saveLocalTts(cacheKey, res.audioBase64, res.cache)
      }
    }
    catch (e: unknown) {
      if ((e as Error).name !== 'AbortError')
        console.error('TTS Task Error:', e)
    }
    finally {
      if (!signal.aborted)
        pageAnalysisTtsCurrent.value++

      taskQueue.value = taskQueue.value.filter(t => t.id !== ttsTask.id)
      queueDone.value += 1

      if (!signal.aborted)
        checkPageAnalysisCompletion()
    }

    return true
  }

  async function processQueueStep(book: Book, signal: AbortSignal): Promise<boolean> {
    taskQueue.value.sort((a, b) => b.priority - a.priority)

    let processed = false

    if (await processPhase1(book, signal) || await processPhase2(book, signal) || await processPhase3(book, signal)) {
      processed = true
    }

    return processed
  }

  async function processQueue() {
    if (isQueueProcessing.value)
      return

    isQueueProcessing.value = true

    pageAnalysisAbortController = new AbortController()
    const signal = pageAnalysisAbortController.signal

    while (taskQueue.value.length > 0 && isQueueProcessing.value) {
      const book = getCurrentBook()

      if (!book) {
        clearQueue()
        break
      }

      const processed = await processQueueStep(book, signal)

      if (signal.aborted)
        break

      if (processed)
        continue

      break
    }

    if (!signal.aborted) {
      isQueueProcessing.value = false
      setTimeout(() => {
        if (taskQueue.value.length === 0) {
          queueTotal.value = 0
          queueDone.value = 0
        }
      }, 2000)
    }
  }

  function handleTaskSuccess(task: AnalysisTask, analysis: LlmAnalysis) {
    if (task.priority === 1 && sidebarSentence.value === task.text) {
      sidebarAnalysis.value = analysis
      isAnalyzing.value = false
    }

    if (task.type === 'sentence') {
      const exists = analysisHistory.value.find(historyItem => historyItem.sentence === task.text)

      if (!exists)
        analysisHistory.value.unshift({ sentence: task.text, analysis, timestamp: Date.now() })

      pageAnalysisSentencesCurrent.value++
    }

    if (task.type === 'word')
      pageAnalysisWordsCurrent.value++
  }

  function handleTaskFailure(task: AnalysisTask) {
    if (task.type === 'sentence')
      pageAnalysisSentencesCurrent.value++

    if (task.type === 'word')
      pageAnalysisWordsCurrent.value++

    queueDone.value++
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

  function resolveEffectiveBook(languageOverride?: string): { book: Book | null, language: string | null } {
    const currentBook = getCurrentBook()
    const language = languageOverride || activeLanguage.value || currentBook?.language || null

    if (!language)
      return { book: null, language: null }

    const book = currentBook || ({ id: 0, language, title: '' } as Book)

    return { book, language }
  }

  function getDictionaryEntry(word: string) {
    const dict = getAnalysisReaderContext()?.getCurrentPageDictionary()

    if (!dict)
      return undefined

    return dict[word] || dict[word.toLowerCase()]
  }

  async function handleSentenceAnalysis(sentence: string, context?: string, targetLanguage?: string) {
    const settingsStore = useGlobalSettingsStore()
    const { book: effectiveBook, language: effectiveLanguage } = resolveEffectiveBook(targetLanguage)

    if (!effectiveBook || !effectiveLanguage || effectiveLanguage === settingsStore.appLanguage)
      return

    sidebarRequest = { bookId: effectiveBook.id, sentence, language: effectiveLanguage, context }
    sidebarSentence.value = sentence
    sidebarOpen.value = true
    sidebarAnalysis.value = null
    await performSentenceAnalysis(sidebarRequest, false)
  }

  async function refreshSentenceAnalysis() {
    if (sidebarRequest && sidebarAnalysis.value && !isAnalyzing.value && !useNetworkStore().effectiveOffline)
      await performSentenceAnalysis(sidebarRequest, true)
  }

  function createAnalysisTasks(sentences: string[], words: string[], options: { doSent: boolean, doWords: boolean, doTtsSent: boolean, doTtsWords: boolean }): AnalysisTask[] {
    const tasks: AnalysisTask[] = []

    if (options.doSent) {
      sentences.forEach(text => tasks.push({
        id: uuidv4(),
        type: 'sentence',
        text,
        priority: 0,
        status: 'pending',
      }))
    }

    if (options.doWords) {
      words.forEach(text => tasks.push({
        id: uuidv4(),
        type: 'word',
        text,
        priority: 0,
        status: 'pending',
      }))
    }

    if (options.doTtsSent) {
      sentences.forEach(text => tasks.push({
        id: uuidv4(),
        type: 'tts_sentence',
        text,
        priority: 0,
        status: 'pending',
      }))
    }

    if (options.doTtsWords) {
      words.forEach(text => tasks.push({
        id: uuidv4(),
        type: 'tts_word',
        text,
        priority: 0,
        status: 'pending',
      }))
    }

    return tasks
  }

  function extractPageTexts(currentPage: PagePayload, options: { sentences: boolean, words: boolean, ttsSentences: boolean, ttsWords: boolean }) {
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

  function setupPageAnalysisState(isBackground: boolean): boolean {
    if (isBackground && isManualPageAnalysisActive.value)
      return false

    cancelPageAnalysis()

    if (!isBackground) {
      isManualPageAnalysisActive.value = true
      isPageAnalysisModalOpen.value = true
    }
    else {
      isAutoPageAnalysisActive.value = true
    }

    return true
  }

  function initPageAnalysisProgress(
    sentences: string[],
    words: string[],
    doSent: boolean,
    doWords: boolean,
    totalTtsItems: number,
  ) {
    isPageAnalysisFinished.value = false
    pageAnalysisSentencesTotal.value = doSent ? sentences.length : 0
    pageAnalysisSentencesCurrent.value = 0
    pageAnalysisWordsTotal.value = doWords ? words.length : 0
    pageAnalysisWordsCurrent.value = 0
    pageAnalysisTtsTotal.value = totalTtsItems
    pageAnalysisTtsCurrent.value = 0
  }

  function checkOptionsSelected(options: { sentences: boolean, words: boolean, ttsSentences: boolean, ttsWords: boolean }, isBackground: boolean): boolean {
    const { sentences: doSent, words: doWords, ttsSentences: doTtsSent, ttsWords: doTtsWords } = options

    if (!doSent && !doWords && !doTtsSent && !doTtsWords) {
      if (!isBackground)
        useToastStore().info('Выберите хотя бы одно действие.')

      return false
    }

    return true
  }

  function calculateTotalItems(
    doActive: boolean,
    activeLen: number,
    doOther: boolean,
    otherLen: number,
  ): number {
    return (doActive ? activeLen : 0) + (doOther ? otherLen : 0)
  }

  async function analyzeWholePage(options: { sentences: boolean, words: boolean, ttsSentences: boolean, ttsWords: boolean }, isBackground: boolean = false) {
    const settingsStore = useGlobalSettingsStore()
    const currentPage = getReaderPage()
    const currentBook = getReaderBook()

    if (!currentPage || !currentBook)
      return

    if (currentBook.language === settingsStore.appLanguage)
      return

    if (!setupPageAnalysisState(isBackground))
      return

    if (!checkOptionsSelected(options, isBackground))
      return

    const { sentences: doSent, words: doWords, ttsSentences: doTtsSent, ttsWords: doTtsWords } = options
    const { sentences, words: rawWords } = extractPageTexts(currentPage, options)
    // Слова не из языка книги в анализ не попадают (сервер их всё равно отклонит) —
    // фильтруем до подсчёта прогресса, чтобы счётчики и очередь не «застревали»
    const bookLanguage = currentBook.language
    const words = rawWords.filter(w => isValidWordForLanguage(w, bookLanguage))

    const totalAnalysisItems = calculateTotalItems(
      doSent,
      sentences.length,
      doWords,
      words.length,
    )
    const totalTtsItems = calculateTotalItems(
      doTtsSent,
      sentences.length,
      doTtsWords,
      words.length,
    )

    if (totalAnalysisItems === 0 && totalTtsItems === 0) {
      if (!isBackground)
        useToastStore().info('На странице нет элементов для обработки.')

      isManualPageAnalysisActive.value = false
      isAutoPageAnalysisActive.value = false

      return
    }

    trackEvent('page_analysis_started', {
      bookId: currentBook.id,
      pageNum: currentPage.pageNum,
      sentences: options.sentences,
      words: options.words,
      ttsSentences: options.ttsSentences,
      ttsWords: options.ttsWords,
      isBackground,
      analysisItems: totalAnalysisItems,
      ttsItems: totalTtsItems,
    })

    initPageAnalysisProgress(
      sentences,
      words,
      doSent,
      doWords,
      totalTtsItems,
    )

    const newTasks: AnalysisTask[] = createAnalysisTasks(sentences, words, {
      doSent,
      doWords,
      doTtsSent,
      doTtsWords,
    })

    taskQueue.value.push(...newTasks)
    queueTotal.value += newTasks.length

    processQueue()
  }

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
    const localChecks = await Promise.all(validWords.map(async (word) => {
      const cached = await repos.analysis.getLocalAnalysis(word, book.language)

      return cached ? null : word
    }))

    return localChecks.filter((word): word is string => word !== null)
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
        await repos.analysis.saveLocalAnalysis(item.sentence, item.analysis, book.language)
      }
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
    const { book } = resolveEffectiveBook()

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
    const language = getCurrentBook()?.language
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

  async function performAiTranslation(currentBook: Book, word: string, controller: AbortController) {
    const settings = useGlobalSettingsStore()
    const targetLanguage = settings.appLanguage
    const isCurrentRequest = () => wordAbortController === controller && targetLanguage === settings.appLanguage

    try {
      const res = await repos.analysis.analyze(
        currentBook.id,
        word,
        currentBook.language,
        undefined,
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

  async function fetchAiTranslation() {
    const { book: currentBook } = resolveEffectiveBook()

    if (!wordPopover.value || wordPopover.value.aiData || !currentBook)
      return

    const word = wordPopover.value.word

    // Слово не из языка книги: AI-анализ не запрашиваем вовсе — попап не ждёт ответа сервера.
    // Латиница разрешена (бренды/сленг в книгах не на латинице — пользователь кликнул осознанно)
    if (!isValidWordForLanguage(word, currentBook.language, { allowLatinFallback: true })) {
      wordPopover.value.isLoading = false
      wordPopover.value.translation ||= i18n.global.t('analysis.wordNotInLanguage')

      return
    }

    if (await checkAndApplyCachedTranslation(word))
      return

    wordAbortController?.abort()
    const controller = new AbortController()
    wordAbortController = controller

    wordPopover.value.isLoading = true
    trackEvent('ai_translation_requested', { word })

    await performAiTranslation(currentBook, word, controller)
  }

  function prepareWordPopover(
    word: string,
    pos: string,
    targetRect: DOMRect,
    target: HTMLElement,
    contextSentence: string | undefined,
    bookId: number,
    entry: { isUserDict?: boolean, transcription?: string, translation?: string } | undefined,
  ) {
    wordPopover.value = {
      word,
      pos,
      targetRect,
      target,
      contextSentence,
      contextBookId: bookId,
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
    languageOverride?: string,
  ) {
    const settingsStore = useGlobalSettingsStore()
    const { book: effectiveBook, language: effectiveLanguage } = resolveEffectiveBook(languageOverride)

    if (!effectiveBook || !effectiveLanguage || effectiveLanguage === settingsStore.appLanguage)
      return

    closeSelectionTooltip()
    activeTokenId.value = `${sentenceId}-${tokenIndex}`

    const entry = getDictionaryEntry(word)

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
    )

    if (!entry && effectiveBook.id === 0) {
      await performStandaloneWordLookup(
        0,
        word,
        pos,
        target.getBoundingClientRect(),
        target,
        controller,
        effectiveLanguage,
      )
    }
    else {
      fetchAiTranslation()
    }
  }

  function applyStandaloneWordResult(
    result: { transcription: string, translation: string, isUserDict?: boolean },
    word: string,
    pos: string,
    targetRect: DOMRect,
    target: HTMLElement,
  ) {
    wordPopover.value = {
      word,
      pos,
      transcription: result.transcription || '',
      translation: result.translation || '',
      targetRect,
      target,
      isLoading: true,
      isSaved: !!result.isUserDict,
    }
    fetchAiTranslation()
  }

  async function performStandaloneWordLookup(
    bookId: number,
    word: string,
    pos: string,
    targetRect: DOMRect,
    target: HTMLElement,
    controller: AbortController,
    language?: string,
  ) {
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

      if (wordAbortController !== controller)
        return

      applyStandaloneWordResult(
        result,
        word,
        pos,
        targetRect,
        target,
      )
    }
    catch (err: unknown) {
      if (err instanceof Error && err.name !== 'AbortError' && wordPopover.value && wordAbortController === controller) {
        wordPopover.value = {
          word,
          pos,
          transcription: '',
          translation: '',
          targetRect,
          target,
          isLoading: true,
          isSaved: false,
        }
        fetchAiTranslation()
      }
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

    await performStandaloneWordLookup(
      bookId,
      word,
      pos,
      targetRect,
      target,
      controller,
    )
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

  async function openAddEditWordModal(wordData: WordPopoverData) {
    const currentBook = getCurrentBook()
    const language = normalizeLanguageCode(currentBook?.language) || 'en'
    const localMatch = dictionaryWords.value.find(w => w.language === language && w.word.toLowerCase() === wordData.word.toLowerCase())

    wordToEdit.value = buildInitialWordToEdit(wordData, language, localMatch)
    const initialWord = wordToEdit.value
    addEditWordModalOpen.value = true

    if (wordData.isSaved && !localMatch) {
      try {
        const existingWord = await repos.dictionary.get(wordData.word, language)

        if (addEditWordModalOpen.value && wordToEdit.value === initialWord) {
          wordToEdit.value = {
            ...existingWord,
            contextSentence: wordData.contextSentence,
            contextBookId: wordData.contextBookId,
          }
        }
      }
      catch {
        // Игнорируем сетевые ошибки, данные уже предзаполнены
      }
    }
  }

  async function saveWordToDict(item: Partial<UserDictItem> & { contextSentence?: string, contextBookId?: number }) {
    const settingsStore = useGlobalSettingsStore()

    if (item.language === settingsStore.appLanguage) {
      useToastStore().info(i18n.global.t('dictionary.cannotSaveSameLanguage'))

      return
    }

    addEditWordModalOpen.value = false

    trackEvent('word_saved_to_dict', { language: item.language })

    appEventBus.emit('DICTIONARY:REQUEST_SAVE_WORD', item)

    if (wordPopover.value && wordPopover.value.word === item.word)
      wordPopover.value.isSaved = true
  }

  async function removeFromDict(word: string, language: string) {
    addEditWordModalOpen.value = false

    trackEvent('word_removed_from_dict', { word })

    appEventBus.emit('DICTIONARY:REQUEST_REMOVE_WORD', { word, language })

    if (wordPopover.value && wordPopover.value.word === word)
      wordPopover.value.isSaved = false
  }

  onScopeDispose(registerSessionCleanup(() => {
    cancelPageAnalysis()
    closePopover()
    closeSelectionTooltip()
    manualAnalysisAbortController?.abort()
    manualAnalysisAbortController = null
    sidebarRequest = null
    prewarmAbortController?.abort()
    prewarmAbortController = null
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

    isManualPageAnalysisActive,
    isAutoPageAnalysisActive,
    isPageAnalysisFinished,
    isPageAnalysisModalOpen,
    isPageAnalysisSetupModalOpen,
    pageActionOpts,
    pageAnalysisSentencesCurrent,
    pageAnalysisSentencesTotal,
    pageAnalysisWordsCurrent,
    pageAnalysisWordsTotal,
    pageAnalysisTtsCurrent,
    pageAnalysisTtsTotal,

    taskQueue,
    isQueueProcessing,
    queueTotal,
    queueDone,
    isBackgroundActive,

    addEditWordModalOpen,
    wordToEdit,

    grammarPopover,
    openGrammarPopover,
    closeGrammarPopover,
    closePopover,
    closeSelectionTooltip,
    clearQueue,
    cancelPageAnalysis,
    closePageAnalysisModal,
    fetchAiTranslation,
    regenerateWordAnalysis,
    handleWordClick,
    lookupStandaloneWord,
    handleSentenceAnalysis,
    refreshSentenceAnalysis,
    analyzeWholePage,
    prewarmPageAnalysis,
    openAddEditWordModal,
    saveWordToDict,
    removeFromDict,
  }
})
