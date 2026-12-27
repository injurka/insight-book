import type { AnalysisTask } from './page-analysis-tasks'
import type { Book, LlmAnalysis, PagePayload } from '~/01.shared/types/models'
import { isValidWordForLanguage } from '@injurka/insight-book-language-utils'
import { computed, onScopeDispose, ref } from 'vue'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { buildBookTtsCacheKey, DEFAULT_TTS_VOICE } from '~/01.shared/constants/tts'
import { useToastStore } from '~/01.shared/notifications/toast.store'
import { useReadingStore } from '~/03.domain/reading'
import { useRepos } from '~/03.domain/repositories'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { createAnalysisTasks, extractPageTexts } from './page-analysis-tasks'

export function usePageAnalysisQueue(onResult: (task: AnalysisTask, analysis: LlmAnalysis) => void) {
  const repos = useRepos()
  const reading = useReadingStore()
  const { trackEvent } = useTracking()
  let pageAnalysisAbortController: AbortController | null = null
  let resetTimer: ReturnType<typeof setTimeout> | undefined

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

  function resetQueue() {
    taskQueue.value = []
    queueTotal.value = 0
    queueDone.value = 0
  }

  function cancelPageAnalysis() {
    clearTimeout(resetTimer)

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
      resetQueue()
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

  async function checkServerCache(book: Book, missingInLocalCache: AnalysisTask[], signal: AbortSignal) {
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
        if (signal.aborted)
          return

        const serverCached = serverCacheMap.get(task.text) as LlmAnalysis

        if (serverCached) {
          await repos.analysis.saveLocalAnalysis(task.text, serverCached, book.language)

          if (signal.aborted)
            return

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

  async function checkAnalysisCache(book: Book, signal: AbortSignal) {
    const pendingCacheTasks = taskQueue.value.filter(taskItem => (taskItem.type === 'sentence' || taskItem.type === 'word') && taskItem.status === 'pending')

    if (pendingCacheTasks.length === 0)
      return false

    const currentChunk = pendingCacheTasks.slice(0, 200)
    currentChunk.forEach(taskItem => taskItem.status = 'checking_cache')

    const hits = await repos.analysis.getLocalAnalyses(currentChunk.map(task => task.text), book.language)
      .catch(() => new Map<string, LlmAnalysis>())

    if (signal.aborted)
      return false

    const missingInLocalCache: AnalysisTask[] = []
    const completed = new Set<string>()

    for (const task of currentChunk) {
      const cached = hits.get(task.text)

      if (cached) {
        handleTaskSuccess(task, cached)
        queueDone.value++
        completed.add(task.id)
      }
      else {
        missingInLocalCache.push(task)
      }
    }

    if (completed.size)
      taskQueue.value = taskQueue.value.filter(task => !completed.has(task.id))

    if (missingInLocalCache.length)
      await checkServerCache(book, missingInLocalCache, signal)

    if (!signal.aborted)
      checkPageAnalysisCompletion()

    return true
  }

  async function runAnalysisBatches(book: Book, signal: AbortSignal) {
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
          if (signal.aborted)
            return

          const task = batch.find(it => it.id === result.id)

          if (task) {
            await repos.analysis.saveLocalAnalysis(task.text, result.analysis, book.language)

            if (signal.aborted)
              return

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

        if (signal.aborted)
          return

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

  async function generateNextAudio(book: Book, signal: AbortSignal) {
    const settingsStore = useGlobalSettingsStore()
    const ttsTask = taskQueue.value.find(taskItem => taskItem.type.startsWith('tts_') && taskItem.status === 'pending')

    if (!ttsTask)
      return false

    ttsTask.status = 'processing'

    try {
      const voice = settingsStore.ttsVoice || DEFAULT_TTS_VOICE
      const cacheKey = buildBookTtsCacheKey(book.id, voice, ttsTask.text.trim().toLowerCase())
      const cached = await repos.analysis.getLocalTts(cacheKey)

      if (!cached && !signal.aborted) {
        const res = await repos.analysis.generateTts(
          book.id,
          ttsTask.text,
          voice,
          signal,
        )

        if (!signal.aborted)
          await repos.analysis.saveLocalTts(cacheKey, res.audioBase64, res.cache)
      }
    }
    catch (e: unknown) {
      if ((e as Error).name !== 'AbortError')
        console.error('TTS Task Error:', e)
    }
    finally {
      if (!signal.aborted) {
        pageAnalysisTtsCurrent.value++
        taskQueue.value = taskQueue.value.filter(t => t.id !== ttsTask.id)
        queueDone.value += 1
        checkPageAnalysisCompletion()
      }
    }

    return true
  }

  async function processQueueStep(book: Book, signal: AbortSignal): Promise<boolean> {
    taskQueue.value.sort((a, b) => b.priority - a.priority)

    return await checkAnalysisCache(book, signal)
      || (!signal.aborted && await runAnalysisBatches(book, signal))
      || (!signal.aborted && await generateNextAudio(book, signal))
  }

  async function processQueue(book: Book) {
    if (isQueueProcessing.value)
      return

    isQueueProcessing.value = true

    pageAnalysisAbortController = new AbortController()
    const signal = pageAnalysisAbortController.signal

    try {
      while (taskQueue.value.length > 0 && !signal.aborted) {
        if (!await processQueueStep(book, signal))
          break
      }
    }
    catch (error) {
      if (!signal.aborted) {
        console.warn('[Analysis] Page processing failed', error)
        cancelPageAnalysis()
      }
    }
    finally {
      if (!signal.aborted) {
        isQueueProcessing.value = false
        resetTimer = setTimeout(() => {
          if (taskQueue.value.length === 0)
            resetQueue()
        }, 2000)
      }
    }
  }

  function handleTaskSuccess(task: AnalysisTask, analysis: LlmAnalysis) {
    onResult(task, analysis)

    if (task.type === 'sentence')
      pageAnalysisSentencesCurrent.value++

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

  function getPageForAnalysis(target?: PagePayload) {
    const settingsStore = useGlobalSettingsStore()
    const { currentBook } = reading
    const currentPage = target ?? reading.currentPage

    if (!currentPage || !currentBook || currentPage.bookId !== currentBook.id)
      return

    if (currentBook.language === settingsStore.appLanguage)
      return

    return { currentPage, currentBook }
  }

  async function analyzeWholePage(options: { sentences: boolean, words: boolean, ttsSentences: boolean, ttsWords: boolean }, isBackground: boolean = false, target?: PagePayload) {
    const page = getPageForAnalysis(target)

    if (!page)
      return

    const { currentPage, currentBook } = page

    if (!checkOptionsSelected(options, isBackground))
      return

    if (!setupPageAnalysisState(isBackground))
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

    void processQueue(currentBook)
  }

  onScopeDispose(cancelPageAnalysis)

  return {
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

    clearQueue: cancelPageAnalysis,
    cancelPageAnalysis,
    closePageAnalysisModal: cancelPageAnalysis,
    analyzeWholePage,
  }
}
