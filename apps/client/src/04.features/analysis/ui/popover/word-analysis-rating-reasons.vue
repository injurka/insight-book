<script setup lang="ts">
import type { WordAnalysisFeedbackReason } from '@injurka/insight-book-contracts'
import { WordAnalysisFeedbackReasonSchema } from '@injurka/insight-book-contracts'
import { useI18n } from 'vue-i18n'

interface Props {
  reason: WordAnalysisFeedbackReason | null
  saving: boolean
}

defineProps<Props>()
const emit = defineEmits<{ select: [reason: WordAnalysisFeedbackReason | null], close: [] }>()
const { t } = useI18n()
const heading = useTemplateRef<HTMLElement>('heading')
const headingId = useId()

onMounted(() => heading.value?.focus({ preventScroll: true }))
</script>

<template>
  <div
    class="reasons"
    role="group"
    :aria-labelledby="headingId"
    :aria-busy="saving"
  >
    <p :id="headingId" ref="heading" tabindex="-1">
      {{ t('analysis.wordAnalysisReasonPrompt') }}
    </p>
    <button
      v-for="option in WordAnalysisFeedbackReasonSchema.options"
      :key="option"
      type="button"
      :aria-pressed="reason === option"
      :disabled="saving"
      @click.stop="emit('select', reason === option ? null : option)"
    >
      {{ t(`analysis.wordAnalysisReasons.${option}`) }}
    </button>
    <button class="dismiss" type="button" @click.stop="emit('close')">
      {{ t(reason ? 'analysis.wordAnalysisReasonClose' : 'analysis.wordAnalysisReasonSkip') }}
    </button>
  </div>
</template>

<style scoped>
.reasons {
  display: grid;
  min-width: 0;
  gap: 2px;
  padding: 5px;
}

p {
  margin: 0;
  padding: 3px 7px;
  font-size: 0.75rem;
  font-weight: 600;
}

p:focus {
  outline: none;
}

.dismiss {
  justify-self: end;
  color: var(--fg-secondary-color);
}
</style>
