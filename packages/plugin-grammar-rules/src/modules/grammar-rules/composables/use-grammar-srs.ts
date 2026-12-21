import type { Ref } from 'vue'
import type { GrammarMasteryLevel, GrammarSrsItem, Rule } from '../../../shared/types'
import { getPluginApi, getPluginContext } from '@injurka/insight-book-plugin-api'
import { computed, onScopeDispose, ref, watchEffect } from 'vue'

const SRS_STORAGE_KEY = 'plugin_grammar_rules_srs_v1'

const INTERVALS_DAYS: Record<GrammarMasteryLevel, number> = {
  new: 0,
  learning: 1,
  review: 4,
  mastered: 21,
}

export function getDueGrammarIds(language: string, ids: string[]) {
  const saved = readSrs()

  return [...new Set(ids)].filter((id) => {
    const next = saved[`${language}:${id}`]?.nextReviewAt

    return !next || Date.parse(next) <= Date.now()
  })
}

function readSrs(): Record<string, GrammarSrsItem> {
  try {
    const scope = getPluginApi('grammar-rules')?.user.getStorageScope?.()

    if (!scope)
      return {}

    const key = `${SRS_STORAGE_KEY}:${scope}`

    return importLegacy(scope, key, JSON.parse(localStorage.getItem(key) || '{}') ?? {})
  }
  catch {
    return {}
  }
}

function importLegacy(scope: string, key: string, current: Record<string, GrammarSrsItem>) {
  const marker = `${SRS_STORAGE_KEY}:migrated`

  if (localStorage.getItem('insight_legacy_plugin_owner') !== scope || localStorage.getItem(marker))
    return current

  const raw = localStorage.getItem(SRS_STORAGE_KEY)

  if (!raw)
    return current

  const legacy: Record<string, GrammarSrsItem> = JSON.parse(raw)
  const merged = { ...legacy, ...current }
  localStorage.setItem(key, JSON.stringify(merged))
  localStorage.setItem(marker, scope)

  return merged
}

export function useGrammarSrs(rules: Ref<Rule[]>, lang: Ref<string>, scope = getPluginApi('grammar-rules')?.user.getStorageScope?.()) {
  const storageKey = scope ? `${SRS_STORAGE_KEY}:${scope}` : null
  const now = ref(Date.now())
  const srsMap = ref<Record<string, GrammarSrsItem>>({})

  const loadFromStorage = () => {
    try {
      const raw = storageKey && localStorage.getItem(storageKey)

      if (raw) {
        srsMap.value = JSON.parse(raw)
      }
    }
    catch {
      srsMap.value = {}
    }
  }

  const saveToStorage = () => {
    try {
      if (storageKey)
        localStorage.setItem(storageKey, JSON.stringify(srsMap.value))
    }
    catch (e) {
      console.warn('Failed to save SRS state', e)
    }
  }

  loadFromStorage()

  if (scope && storageKey) {
    try {
      srsMap.value = importLegacy(scope, storageKey, srsMap.value)
    }
    catch (error) {
      console.warn('Failed to import legacy SRS state', error)
    }
  }

  const getRuleSrs = (ruleId: string): GrammarSrsItem => {
    const key = `${lang.value}:${ruleId}`

    if (!srsMap.value[key]) {
      srsMap.value[key] = {
        ruleId,
        lang: lang.value,
        mastery: 'new',
        streak: 0,
        totalAttempts: 0,
        correctAttempts: 0,
        lastReviewedAt: null,
        nextReviewAt: null,
      }
    }

    return srsMap.value[key]
  }

  const recordRuleResult = (ruleId: string, isCorrect: boolean) => {
    const key = `${lang.value}:${ruleId}`
    const item = getRuleSrs(ruleId)

    item.totalAttempts++
    item.lastReviewedAt = new Date().toISOString()

    if (isCorrect) {
      item.correctAttempts++
      item.streak++

      if (item.streak >= 4) {
        item.mastery = 'mastered'
      }
      else if (item.streak >= 2) {
        item.mastery = 'review'
      }
      else {
        item.mastery = 'learning'
      }
    }
    else {
      item.streak = 0
      item.mastery = 'learning'
    }

    const intervalDays = INTERVALS_DAYS[item.mastery]
    const nextDate = new Date()
    nextDate.setDate(nextDate.getDate() + intervalDays)
    item.nextReviewAt = nextDate.toISOString()

    srsMap.value = { ...srsMap.value, [key]: item }
    saveToStorage()
    getPluginContext('grammar-rules')?.learning?.report('rules', lang.value, ruleId)
  }

  const updateClock = () => {
    now.value = Date.now()
  }
  document.addEventListener('visibilitychange', updateClock)
  onScopeDispose(() => document.removeEventListener('visibilitychange', updateClock))
  watchEffect((onCleanup) => {
    let next = Infinity

    for (const item of Object.values(srsMap.value)) {
      const due = Date.parse(item.nextReviewAt ?? '')

      if (due > now.value && due < next)
        next = due
    }

    if (Number.isFinite(next)) {
      const timer = setTimeout(updateClock, Math.min(2_147_483_647, Math.max(0, next - Date.now())))
      onCleanup(() => clearTimeout(timer))
    }
  }, { flush: 'sync' })

  const rulesDueForReview = computed(() => {
    return rules.value.filter((r) => {
      const item = getRuleSrs(r.id)

      if (item.mastery === 'new')
        return true

      if (!item.nextReviewAt)
        return true

      return new Date(item.nextReviewAt).getTime() <= now.value
    })
  })

  const stats = computed(() => {
    const currentRules = rules.value
    let newCount = 0
    let learningCount = 0
    let reviewCount = 0
    let masteredCount = 0

    for (const r of currentRules) {
      const item = getRuleSrs(r.id)

      switch (item.mastery) {
        case 'new':
          newCount++
          break
        case 'learning':
          learningCount++
          break
        case 'review':
          reviewCount++
          break
        case 'mastered':
          masteredCount++
          break
      }
    }

    const total = currentRules.length || 1
    const progressPercent = Math.round((masteredCount / total) * 100)

    return {
      total: currentRules.length,
      newCount,
      learningCount,
      reviewCount,
      masteredCount,
      progressPercent,
    }
  })

  return {
    getRuleSrs,
    recordRuleResult,
    rulesDueForReview,
    stats,
  }
}
