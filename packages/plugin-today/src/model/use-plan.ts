import type { LearningBook, LearningContext, LearningFeed, StudyCard } from '@injurka/insight-book-plugin-api'
import type { Candidate, PlanItem } from './plan'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useText } from '../locales'
import { buildPlan, estimateSeconds, quota } from './plan'
import { useToday } from './runtime'

function cardOrder(cards: StudyCard[], level: string) {
  const match = (card: StudyCard) => level && card.difficulty?.toLowerCase() === level.toLowerCase() ? 1 : 0

  return [...cards].sort((a, b) => match(b) - match(a) || b.lapses - a.lapses)
}

function nextBook(books: LearningBook[], id: number) {
  return books.find(item => item.id === id)
    ?? books.find(item => item.status === 'reading' || !item.status)
    ?? books.find(item => item.status !== 'have-read')
}

export function usePlan() {
  const today = useToday()
  const {
    api,
    day,
    language,
    date,
    journal,
    history,
    settings,
    start,
    record,
    update,
    active,
  } = today
  const t = useText()
  const shelf = shallowRef<LearningBook[]>([])
  const feed = shallowRef<LearningFeed>()
  const extra = shallowRef<Candidate[]>([])
  const loading = ref(false)
  const failed = ref(false)
  const readable = ref(true)
  const revision = ref(0)
  const sessionCards = shallowRef<StudyCard[]>([])
  const review = ref(false)
  const reviewKey = ref('')
  const quoteIndex = ref(0)
  const showQuote = ref(false)
  const books = computed(() => shelf.value.filter(book => book.language === language.value && book.totalPages > 0))
  const book = computed(() => nextBook(books.value, settings.value.bookId))
  const languages = computed(() => [...new Set([language.value, ...shelf.value.map(item => item.language), ...feed.value?.languages ?? [], 'en', 'zh', 'ja', 'ru'])])
  const minutes = computed(() => day.value?.minutes ?? settings.value.minutes)
  const previous = computed(() => history.value.filter(([key]) => !key.startsWith(date.value)).slice(0, 7).map(([, row]) => row))
  const readingPage = computed(() => {
    const current = book.value

    if (!current)
      return 1

    const done = new Set(day.value?.tasks[`core:read-${current.id}`]?.items)
    let page = current.currentPage || 1

    while (page <= current.totalPages && done.has(String(page)))
      page++

    return page
  })
  const remaining = computed(() => book.value ? Math.max(0, book.value.totalPages - readingPage.value + 1) : 0)
  const goal = computed(() => quota(
    settings.value,
    history.value.filter(([key]) => key >= settings.value.started).map(([, row]) => row),
    date.value,
    remaining.value,
  ))
  const cards = computed(() => cardOrder(feed.value?.cards ?? [], settings.value.goal === 'level' ? settings.value.level : ''))
  const quotes = computed(() => {
    if (!feed.value?.quotes.length || !Intl.Segmenter)
      return []

    const tokenizer = new Intl.Segmenter(undefined, { granularity: 'word' })

    return (feed.value?.quotes ?? []).filter(quote => quote.text.length < 500
      && Array.from(tokenizer.segment(quote.text)).filter(part => part.isWordLike).length >= 2)
  })
  const quote = computed(() => quotes.value[quoteIndex.value])
  const weak = computed(() => cards.value.filter(card => card.lapses > 0 || card.state === 3).slice(0, 5))
  const candidates = computed(() => {
    const rows: Candidate[] = []

    function add(
      id: string,
      title: string,
      category: Candidate['category'],
      available: number,
      seconds: number,
    ) {
      const key = `core:${id}`
      const task = day.value?.tasks[key]
      const done = task?.items.length ?? 0
      const count = id === 'quote' ? Math.max(available, done) : available + done

      if (!count)
        return

      rows.push({
        provider: 'core',
        id,
        title,
        category,
        total: count,
        offline: true,
        minutes: count * estimateSeconds(previous.value, id.startsWith('read-') ? 'core:read-' : key, seconds) / 60,
      })
    }

    const graded = new Set([...(day.value?.tasks['core:review']?.items ?? []), ...(day.value?.tasks['core:new']?.items ?? [])])
    const pending = cards.value.filter(card => !graded.has(String(card.id)))
    const fresh = pending.filter(card => !card.reps).length
    add(
      'review',
      t('review'),
      'review',
      pending.length - fresh,
      18,
    )
    add(
      'new',
      t('new'),
      'vocabulary',
      fresh,
      36,
    )
    add(
      'quote',
      t('quote'),
      'vocabulary',
      Math.min(3, quotes.value.length),
      60,
    )

    if (book.value && readable.value) {
      add(
        `read-${book.value.id}`,
        book.value.title,
        'reading',
        remaining.value,
        95,
      )
    }

    return [...rows, ...extra.value]
  })
  const plan = computed(() => buildPlan(
    candidates.value,
    settings.value,
    day.value,
    previous.value,
    api.offline(),
  ))
  const next = computed(() => {
    const pending = plan.value.filter(row => row.completed < row.total && !row.skipped)

    return pending.find(row => row.key === active.value) ?? pending[0]
  })
  const percent = computed(() => {
    const rows = plan.value.filter(row => !row.skipped)
    const total = rows.reduce((sum, row) => sum + row.total, 0)
    const done = rows.reduce((sum, row) => sum + row.completed, 0)

    return total ? Math.round(done / total * 100) : 0
  })

  let controller = new AbortController()

  function context(signal: AbortSignal): LearningContext {
    return {
      language: language.value,
      book: book.value,
      minutes: minutes.value,
      due: feed.value?.due,
      offline: api.offline(),
      signal,
      topic: ['speaking', 'travel'].includes(settings.value.goal) ? settings.value.topic : '',
    }
  }

  async function loadProviders(taskContext: LearningContext) {
    const results = await Promise.allSettled([...api.providers()].map(async ([provider, source]) => {
      const items = await source.getTasks(taskContext)

      return items.map(item => ({ ...item, title: item.title || t(item.category), provider }))
    }))
    taskContext.signal.throwIfAborted()
    extra.value = results.flatMap(result => result.status === 'fulfilled' ? result.value : [])

    if (results.some(item => item.status === 'rejected'))
      failed.value = true
  }

  function defaultLanguage() {
    return shelf.value.find(item => item.status === 'reading')?.language ?? shelf.value[0]?.language ?? feed.value?.languages[0] ?? 'en'
  }

  async function loadFeed(signal: AbortSignal) {
    const requested = language.value
    const [list, result] = await Promise.allSettled([api.books(), api.feed(requested, signal)])
    signal.throwIfAborted()
    shelf.value = list.status === 'fulfilled' ? list.value : []
    feed.value = result.status === 'fulfilled' ? result.value : undefined
    failed.value = list.status === 'rejected' || result.status === 'rejected'

    if (!settings.value.language)
      settings.value.language = defaultLanguage()

    return requested === language.value
  }

  async function reload() {
    controller.abort()
    controller = new AbortController()
    const { signal } = controller
    extra.value = []
    feed.value = undefined
    failed.value = false
    loading.value = Boolean(api.scope())

    if (!loading.value)
      return

    try {
      if (!await loadFeed(signal))
        return

      const selected = book.value
      const available = !selected || !api.offline() || await api.canRead(selected, Math.min(selected.totalPages, readingPage.value))
      signal.throwIfAborted()
      readable.value = available
      loading.value = false
      await loadProviders(context(signal))
    }
    catch {
      if (!signal.aborted)
        failed.value = true
    }
    finally {
      if (!signal.aborted)
        loading.value = false
    }
  }

  watch([api.scope, language, date, api.offline, () => settings.value.bookId, () => [...api.providers().keys()].join(','), revision], () => {
    review.value = false
    showQuote.value = false
    shelf.value = []
    sessionCards.value = []
    void reload()
  }, { immediate: true })
  onScopeDispose(() => controller.abort())

  function changeTime(value: number, light = false) {
    if (!light) {
      settings.value.minutes = value
      journal.value.changed = Date.now()
    }

    const tasks = Object.fromEntries(Object.entries(day.value?.tasks ?? {}).filter(([, task]) => task.items.length || task.skipped))
    const revised = buildPlan(
      candidates.value,
      settings.value,
      {
        minutes: value,
        light,
        ended: false,
        tasks: {},
        at: Date.now(),
      },
      previous.value,
      api.offline(),
    )

    for (const item of revised) {
      const saved = tasks[item.key]

      if (saved)
        tasks[item.key] = { ...saved, total: Math.max(saved.items.length, item.total), at: Date.now() }
    }

    update({ minutes: value, light, ended: false, tasks })
  }

  function beginReview(item: PlanItem) {
    const done = [...(day.value?.tasks['core:new']?.items ?? []), ...(day.value?.tasks['core:review']?.items ?? [])]
    const selected = cards.value.filter(card => (!card.reps === (item.id === 'new')) && !done.includes(String(card.id)))

    sessionCards.value = selected.slice(0, item.total - item.completed)
    reviewKey.value = item.key
    review.value = sessionCards.value.length > 0

    if (!review.value)
      revision.value++
  }

  function beginQuote(key: string) {
    const done = day.value?.tasks[key]?.items ?? []
    quoteIndex.value = quotes.value.findIndex(row => !done.includes(String(row.id)))
    showQuote.value = quoteIndex.value >= 0
  }

  async function beginProvider(item: PlanItem) {
    await api.providers().get(item.provider)?.startTask(item.id, {
      ...context(controller.signal),
      limit: item.total - item.completed,
      completed: [...(day.value?.tasks[item.key]?.items ?? [])],
    })
  }

  async function begin(item: PlanItem) {
    start(item)

    try {
      if (item.provider !== 'core') {
        await beginProvider(item)
      }
      else if (item.category === 'reading' && book.value) {
        await api.openReader(book.value.id, readingPage.value)
      }
      else if (item.id === 'quote') {
        beginQuote(item.key)
      }
      else {
        beginReview(item)
      }
    }
    catch {
      failed.value = true
    }
  }

  function recordCard(id: number, grade: number) {
    const card = sessionCards.value.find(item => item.id === id)

    if (card)
      record(reviewKey.value, String(id), grade === 1 ? card.word : undefined)
  }

  function recordQuote() {
    if (quote.value)
      record('core:quote', String(quote.value.id))
  }

  function nextQuote() {
    const task = day.value?.tasks['core:quote']
    const index = quotes.value.findIndex((entry, i) => i > quoteIndex.value && !task?.items.includes(String(entry.id)))

    if (!task || task.items.length >= task.total || index < 0)
      showQuote.value = false
    else
      quoteIndex.value = index
  }

  return {
    ...today,
    plan,
    next,
    percent,
    minutes,
    languages,
    books,
    book,
    readable,
    goal,
    feed,
    weak,
    loading,
    failed,
    changeTime,
    begin,
    review,
    sessionCards,
    recordCard,
    quote,
    showQuote,
    recordQuote,
    nextQuote,
    reload: () => revision.value++,
  }
}
