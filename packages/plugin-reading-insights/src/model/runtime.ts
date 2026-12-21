import type { LearningApi, LearningBook, ReadingProfile } from '@injurka/insight-book-plugin-api'
import type { InsightJournal } from './profile'
import { useLearningRecord } from '@injurka/insight-book-plugin-api'
import { computed, effectScope, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { describeBook, journalSchema, mergeInsights } from './profile'

function createInsights(api: LearningApi) {
  const { data: journal, status, sync } = useLearningRecord<InsightJournal>(api, {
    id: 'reading-insights',
    initial: () => journalSchema.parse({}),
    parse: value => journalSchema.parse(value),
    merge: mergeInsights,
  })
  const settings = computed(() => journal.value.settings)
  const book = shallowRef<LearningBook>()
  const profile = shallowRef<ReadingProfile>()
  const readerPracticeOpen = ref(false)
  const loading = ref(false)
  const error = ref(false)
  const added = ref(new Map<string, string>())
  const result = computed(() => book.value && profile.value && describeBook(
    book.value,
    profile.value,
    journal.value,
    added.value,
  ))
  const chapters = computed(() => result.value?.chapters ?? [])
  const chapterMap = computed(() => new Map(chapters.value.map(item => [item.first, item])))
  let preparation: { id: string, completed: readonly string[] } | undefined
  let request: Promise<void> | undefined
  let controller: AbortController | undefined

  function clear() {
    added.value.clear()
    controller?.abort()
    request = undefined
    book.value = undefined
    profile.value = undefined
    loading.value = false
    error.value = false
  }

  onScopeDispose(clear)
  watch(api.scope, () => {
    readerPracticeOpen.value = false
    preparation = undefined
    clear()
  }, { flush: 'sync' })
  watch(api.offline, (offline) => {
    if (!offline && book.value && error.value)
      void load(book.value, true)
  })

  function sameEdition(item: LearningBook) {
    const current = book.value

    return current && item.id === current.id && item.language === current.language
      && item.totalPages === current.totalPages && item.updatedAt === current.updatedAt
  }

  function reuse(item: LearningBook) {
    if (item.toc?.length && !book.value?.toc?.length)
      book.value = item

    return request
  }

  function load(item: LearningBook, reload = false) {
    if (!api.scope())
      return

    if (sameEdition(item) && (!reload || loading.value) && !error.value)
      return reuse(item)

    clear()
    book.value = item
    loading.value = true
    controller = new AbortController()
    const { signal } = controller
    request = api.vocabulary(item.id, signal).then((value) => {
      signal.throwIfAborted()

      if (value.totalPages !== item.totalPages || value.language !== item.language.split('-')[0].toLowerCase())
        throw new Error('Book edition changed')

      profile.value = value
    }).catch(() => {
      if (!signal.aborted)
        error.value = true
    }).finally(() => {
      if (!signal.aborted)
        loading.value = false
    })

    return request
  }

  function remember() {
    const current = book.value
    const stats = result.value

    if (!current || !stats?.unique)
      return

    const at = Date.now()
    const date = new Date(at).toISOString().slice(0, 10)
    const key = `${current.id}:${date}`
    const previous = journal.value.history[key]

    if (previous?.known === stats.known && previous.unique === stats.unique)
      return

    const next = {
      ...journal.value.history,
      [key]: {
        title: current.title,
        language: current.language,
        at,
        known: stats.known,
        unique: stats.unique,
      },
    }

    journal.value.history = Object.fromEntries(Object.entries(next).sort(([, a], [, b]) => b.at - a.at).slice(0, 365))
  }

  watch(result, remember)

  function mark(word: string, value: 'known' | 'auto') {
    const language = profile.value?.language

    if (language)
      journal.value.marks[`${language}:${word}`] = { at: Date.now(), value }
  }

  function savePace(page: number, seconds: number) {
    const language = profile.value?.language
    const tokens = chapters.value.find(item => item.first <= page && page <= item.last)?.pageCounts.get(page)?.total

    if (!language || !tokens || seconds < 5 || seconds > 600)
      return

    const old = journal.value.pace[language] ?? { tokens: 0, seconds: 0 }
    journal.value.pace[language] = {
      tokens: old.tokens + tokens,
      seconds: old.seconds + seconds,
      at: Date.now(),
    }
  }

  function nextChapter(current: number) {
    return chapters.value.find(chapter => chapter.first > current) ?? chapters.value.find(chapter => chapter.last >= current)
  }

  function takeCompleted(bookId: number, first: number) {
    const words = preparation?.id === `${bookId}-${first}` ? preparation.completed : []
    preparation = undefined

    return new Set(words)
  }

  api.registerProvider({
    async getTasks(context) {
      if (!settings.value.today || !context.book)
        return []

      const item = await api.book(context.book.id, context.signal)
      context.signal.throwIfAborted()

      if (!item)
        return []

      await load(item)
      context.signal.throwIfAborted()
      const next = nextChapter(context.book.currentPage ?? 1)

      if (!sameEdition(item) || !next?.recommendations.length || !settings.value.today)
        return []

      return [{
        id: `${item.id}-${next.first}`,
        title: next.title || item.title,
        category: 'vocabulary' as const,
        total: next.recommendations.length,
        itemIds: next.recommendations.map(entry => entry.word),
        minutes: Math.ceil(next.recommendations.length * 0.4),
        offline: true,
        priority: 2,
      }]
    },
    async startTask(id, context) {
      const [bookId, first] = id.split('-').map(Number)
      preparation = { id, completed: context.completed ?? [] }
      await api.openBook(bookId, first, context.limit)
    },
  })

  return {
    api,
    load,
    journal,
    settings,
    book,
    result,
    chapters,
    chapterMap,
    pageStats(page: number) {
      if (!book.value || !profile.value)
        return

      return describeBook(
        book.value,
        profile.value,
        journal.value,
        added.value,
        [
          { first: page, last: page, title: '' },
        ],
      ).chapters[0]
    },
    status,
    sync,
    loading,
    error,
    mark,
    readerPracticeOpen,
    completeWord(
      item: LearningBook,
      first: number,
      word: string,
      known: boolean,
    ) {
      if (known)
        mark(word, 'known')

      api.report(`${item.id}-${first}`, item.language, word)
    },
    added,
    takeCompleted,
    savePace,
  }
}

let runtime: ReturnType<typeof createInsights> | undefined
let scope: ReturnType<typeof effectScope> | undefined

export function activateInsights(api: LearningApi) {
  scope = effectScope(true)
  runtime = scope.run(() => createInsights(api))
}

export function deactivateInsights() {
  scope?.stop()
  runtime = undefined
}

export function useInsights() {
  if (!runtime)
    throw new Error('Reading Insights is disabled')

  return runtime
}
