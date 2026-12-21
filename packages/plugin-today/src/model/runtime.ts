import type { InsightBookPluginContext, LearningApi, LearningProgress } from '@injurka/insight-book-plugin-api'
import type { Activity, Day, PlanItem, TodayJournal } from './plan'
import { useLearningRecord } from '@injurka/insight-book-plugin-api'
import { computed, effectScope, onScopeDispose, ref, watch } from 'vue'
import { messages } from '../locales'
import { journalSchema, localDate, mergeToday, recentDays, summarize } from './plan'

function createToday(api: LearningApi, ctx: InsightBookPluginContext) {
  const { data: journal, status, sync } = useLearningRecord<TodayJournal>(api, {
    id: 'today',
    initial: () => journalSchema.parse({}),
    parse: value => journalSchema.parse(value),
    merge: mergeToday,
  })
  const settings = computed(() => journal.value.settings)
  const date = ref(localDate())
  const active = ref('')
  const language = computed(() => settings.value.language || 'en')
  const key = computed(() => `${date.value}:${language.value}`)
  const day = computed<Day | undefined>(() => journal.value.days[key.value])
  const history = computed(() => recentDays(journal.value.days, date.value, language.value))
  const reminder = ref('')
  let lastAction = Date.now()

  function update(patch: Partial<Day>) {
    const next = {
      minutes: settings.value.minutes,
      ended: false,
      tasks: {},
      ...day.value,
      ...patch,
      at: Date.now(),
    }
    const days = { ...journal.value.days, [key.value]: next }
    journal.value.days = Object.fromEntries(Object.entries(days).sort(([, a], [, b]) => b.at - a.at).slice(0, 120))
  }

  function start(item: PlanItem, skipped = false) {
    const task = day.value?.tasks[item.key]
    const entry: Activity = {
      items: [],
      seconds: 0,
      mistakes: [],
      ...task,
      skipped,
      title: item.title,
      total: item.total,
      at: Date.now(),
    }
    update({ tasks: { ...day.value?.tasks, [item.key]: entry }, ended: false })
    active.value = skipped ? '' : item.key
    lastAction = Date.now()
  }

  function canRecord(entry: Activity, value: string) {
    return !entry.skipped && !day.value?.ended && !entry.items.includes(value) && entry.items.length < entry.total
  }

  function record(id: string, value: string, mistake?: string) {
    const entry = day.value?.tasks[id]

    if (!entry || !canRecord(entry, value))
      return

    const time = Date.now()
    const changed = {
      ...entry,
      at: time,
      items: [...entry.items, value],
      seconds: entry.seconds + Math.max(1, Math.min(600, Math.round((time - lastAction) / 1000))),
      mistakes: mistake ? [...entry.mistakes, mistake] : entry.mistakes,
    }
    lastAction = time
    update({ tasks: { ...day.value?.tasks, [id]: changed } })

    if (changed.items.length >= entry.total && active.value === id)
      active.value = ''
  }

  function report({ provider, task, language: lang, item }: LearningProgress) {
    const id = `${provider}:${task}`

    if (lang === language.value && active.value === id)
      record(id, item)
  }

  function setReminder(time: string) {
    reminder.value = time
    localStorage.setItem(`today-reminder:${api.scope()}`, time)
  }

  function tick() {
    date.value = localDate()
    const scope = api.scope()

    if (!scope || !reminder.value || typeof Notification === 'undefined' || Notification.permission !== 'granted')
      return

    const now = new Date().toTimeString().slice(0, 5)
    const last = `today-notified:${scope}`

    if (now !== reminder.value || localStorage.getItem(last) === date.value || day.value?.ended)
      return

    localStorage.setItem(last, date.value)
    notify()
  }

  function notify() {
    const labels = messages[ctx.locale as keyof typeof messages] ?? messages.en

    try {
      const notification = new Notification(labels.name, { body: labels.reminderText })
      notification.onclick = () => {
        window.focus()
        void api.openPlugin()
      }
    }
    catch {
      setReminder('')
    }
  }

  watch([api.scope, key], ([scope]) => {
    active.value = ''
    reminder.value = scope ? localStorage.getItem(`today-reminder:${scope}`) || '' : ''
  }, { immediate: true })
  const unsubscribe = api.onProgress(report)
  const timer = setInterval(tick, 30000)
  document.addEventListener('visibilitychange', tick)
  onScopeDispose(() => {
    unsubscribe()
    clearInterval(timer)
    document.removeEventListener('visibilitychange', tick)
  })

  const summary = computed(() => summarize(day.value))

  return {
    api,
    ctx,
    date,
    journal,
    language,
    settings,
    history,
    day,
    summary,
    start,
    active,
    update,
    record,
    sync,
    status,
    reminder,
    setReminder,
  }
}

let runtime: ReturnType<typeof createToday> | undefined
let scope: ReturnType<typeof effectScope> | undefined

export function activateToday(api: LearningApi, ctx: InsightBookPluginContext) {
  scope = effectScope(true)
  runtime = scope.run(() => createToday(api, ctx))
}

export function deactivateToday() {
  scope?.stop()
  runtime = undefined
}

export function useToday() {
  if (!runtime)
    throw new Error('Today is disabled')

  return runtime
}
