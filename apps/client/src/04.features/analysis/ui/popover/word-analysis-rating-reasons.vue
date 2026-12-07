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
    <div class="reason-header">
      <p :id="headingId" ref="heading" tabindex="-1">
        {{ t('analysis.wordAnalysisReasonPrompt') }}
      </p>
      <button class="dismiss" type="button" @click.stop="emit('close')">
        {{ t(reason ? 'analysis.wordAnalysisReasonClose' : 'analysis.wordAnalysisReasonSkip') }}
      </button>
    </div>

    <div class="reason-options">
      <button
        v-for="option in WordAnalysisFeedbackReasonSchema.options"
        :key="option"
        class="reason-chip"
        type="button"
        :aria-pressed="reason === option"
        :disabled="saving"
        @click.stop="emit('select', reason === option ? null : option)"
      >
        {{ t(`analysis.wordAnalysisReasons.${option}`) }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.reasons {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 12px 10px;
  border-top: 1px solid var(--border-primary-color);
  background: var(--bg-secondary-color);
}

.reason-header,
.reason-options {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
}

.reason-header {
  justify-content: space-between;
  gap: 8px;
}

.reason-header p {
  margin: 0;
  color: var(--fg-primary-color);
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.25;
}

.reason-header p:focus {
  outline: none;
}

.reason-options {
  gap: 6px;
}

button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  cursor: pointer;
  font: inherit;
  font-size: 0.75rem;
  line-height: 1.2;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.12s ease;
}

button:focus-visible {
  outline: 2px solid var(--fg-accent-color);
  outline-offset: 1px;
}

.dismiss {
  margin-inline-start: auto;
  min-height: 24px;
  padding: 2px 6px;
  border-radius: 6px;
  background: transparent;
  color: var(--fg-secondary-color);
}

.reason-chip {
  max-width: 100%;
  min-height: 26px;
  padding: 4px 10px;
  border-color: var(--border-primary-color);
  border-radius: 999px;
  background: var(--bg-tertiary-color);
  color: var(--fg-primary-color);
  font-weight: 500;
  text-align: center;
  overflow-wrap: anywhere;
}

.reason-chip:active:not(:disabled) {
  transform: scale(0.97);
}

.reason-chip[aria-pressed='true'] {
  border-color: var(--fg-accent-color);
  background: var(--bg-accent-overlay-color);
  color: var(--fg-accent-color);
}

.reason-chip:disabled {
  cursor: wait;
  opacity: 0.6;
}

@media (hover: hover) {
  .dismiss:hover {
    background: var(--bg-hover-color);
    color: var(--fg-primary-color);
  }

  .reason-chip:hover:not(:disabled, [aria-pressed='true']) {
    background: var(--bg-hover-color);
  }
}
</style>
