import type { Rule } from '../../../shared/types'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { generateRuleExplanationViaLlm } from '../../../shared/lib/api'

const EXPLANATION_CACHE_PREFIX = 'plugin_grammar_rule_explanation_'

function getCachedExplanation(ruleId: string): string | null {
  try {
    return localStorage.getItem(`${EXPLANATION_CACHE_PREFIX}${ruleId}`)
  }
  catch {
    return null
  }
}

function setCachedExplanation(ruleId: string, text: string) {
  try {
    localStorage.setItem(`${EXPLANATION_CACHE_PREFIX}${ruleId}`, text)
  }
  catch (e) {
    console.warn('[Rule Details] Failed to cache explanation', e)
  }
}

export function useRuleDetails() {
  const { locale } = useI18n()
  const selectedRule = ref<Rule | null>(null)
  const isModalOpen = ref(false)
  const explanation = ref('')
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  let requestId = 0

  const regenerate = async () => {
    const rule = selectedRule.value

    if (!rule || isLoading.value)
      return

    const lang = locale.value
    const id = ++requestId
    isLoading.value = true
    error.value = null
    explanation.value = ''

    try {
      const generated = await generateRuleExplanationViaLlm(rule, lang)

      if (id !== requestId)
        return

      if (generated) {
        explanation.value = generated
        setCachedExplanation(`${lang}:${rule.id}`, generated)
      }
      else {
        error.value = 'Failed to generate explanation'
      }
    }
    catch (e: unknown) {
      if (id !== requestId)
        return

      const msg = e instanceof Error ? e.message : 'Error generating explanation'
      error.value = msg
      console.warn('[Rule Details] Generation error:', msg)
    }
    finally {
      if (id === requestId)
        isLoading.value = false
    }
  }

  const openRuleDetails = (rule: Rule) => {
    requestId++
    selectedRule.value = rule
    isModalOpen.value = true
    isLoading.value = false
    error.value = null
    explanation.value = getCachedExplanation(`${locale.value}:${rule.id}`) || ''
  }

  const closeRuleDetails = () => {
    isModalOpen.value = false
  }

  return {
    selectedRule,
    isModalOpen,
    explanation,
    isLoading,
    error,
    openRuleDetails,
    regenerate,
    closeRuleDetails,
  }
}
