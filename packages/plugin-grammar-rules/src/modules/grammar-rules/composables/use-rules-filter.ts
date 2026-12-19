import type { Ref } from 'vue'
import type { LanguageConfig, Rule } from '../../../shared/types'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

function normalize(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

function matchesSearch(rule: Rule, query: string): boolean {
  if (!query)
    return true

  if ([rule.title, rule.description, rule.pattern, ...rule.tags].some(text => text && normalize(text).includes(query)))
    return true

  const compact = query.replaceAll(' ', '')

  return rule.examples.some((ex) => {
    if ([ex.sentence, ex.translation, ex.contextNotes, ex.phonetic].some(text => text && normalize(text).includes(query)))
      return true

    return rule.lang === 'zh' && ex.phonetic && normalize(ex.phonetic).replaceAll(' ', '').includes(compact)
  })
}

function matchesSelectedCategory(rule: Rule, category: string): boolean {
  return category === 'all' || rule.category === category
}

function matchesSelectedLevel(rule: Rule, level: string): boolean {
  const ruleLevel = rule.level || rule.hskLevel || 'all'

  return level === 'all' || ruleLevel === level
}

export function useRulesFilter(rules: Ref<Rule[]>, currentConfig?: Ref<LanguageConfig>) {
  const { t, te } = useI18n()
  const searchQuery = ref('')
  const selectedCategory = ref('all')
  const selectedLevel = ref('all')

  // Reset filters if language changes
  if (currentConfig) {
    watch(currentConfig, () => {
      searchQuery.value = ''
      selectedCategory.value = 'all'
      selectedLevel.value = 'all'
    })
  }

  const levelCounts = computed(() => {
    const counts: Record<string, number> = { all: rules.value.length }

    for (const rule of rules.value) {
      const lvl = rule.level || rule.hskLevel || 'other'
      counts[lvl] = (counts[lvl] || 0) + 1
    }

    return counts
  })

  const categoryCounts = computed(() => {
    const counts: Record<string, number> = { all: rules.value.length }

    for (const rule of rules.value) {
      counts[rule.category] = (counts[rule.category] || 0) + 1
    }

    return counts
  })

  const categoryOptions = computed(() => {
    if (currentConfig?.value?.categories) {
      return currentConfig.value.categories.map(c => ({
        value: c.id,
        label: te(c.titleKey) ? t(c.titleKey) : c.id,
        color: c.color,
        count: categoryCounts.value[c.id] || 0,
      }))
    }

    return [{ value: 'all', label: t('plugins.grammar-rules.catAll'), count: rules.value.length }]
  })

  const levelOptions = computed(() => {
    if (currentConfig?.value?.levels) {
      return currentConfig.value.levels.filter(l => levelCounts.value[l.id]).map(l => ({
        value: l.id,
        label: l.label,
        count: levelCounts.value[l.id] || 0,
      }))
    }

    return [{ value: 'all', label: t('plugins.grammar-rules.levelAll'), count: rules.value.length }]
  })

  const filteredRules = computed(() => {
    const query = normalize(searchQuery.value.trim())

    return rules.value.filter((rule) => {
      return matchesSearch(rule, query)
        && matchesSelectedCategory(rule, selectedCategory.value)
        && matchesSelectedLevel(rule, selectedLevel.value)
    })
  })

  const resetFilters = () => {
    searchQuery.value = ''
    selectedCategory.value = 'all'
    selectedLevel.value = 'all'
  }

  const isFiltered = computed(() => {
    return Boolean(searchQuery.value.trim()) || selectedCategory.value !== 'all' || selectedLevel.value !== 'all'
  })

  return {
    searchQuery,
    selectedCategory,
    selectedLevel,
    categoryOptions,
    levelOptions,
    levelCounts,
    categoryCounts,
    filteredRules,
    resetFilters,
    isFiltered,
  }
}
