<script setup lang="ts">
import type { WordAnalysisVote } from '@injurka/insight-book-contracts'
import type { WordAnalysisRatingStatus } from '../../model'
import { Icon } from '@iconify/vue'
import { useI18n } from 'vue-i18n'
import { KitTooltip } from '~/02.kit/molecules/kit-tooltip/ui'

interface Props {
  status: WordAnalysisRatingStatus
  vote: WordAnalysisVote | null
  isSaving: boolean
}

defineProps<Props>()

const emit = defineEmits<{
  vote: [value: WordAnalysisVote]
  editReason: []
}>()

const { t } = useI18n()
const labelId = useId()

const options = [
  { value: 'up', icon: 'mdi:thumb-up', label: 'analysis.wordAnalysisVoteUp' },
  { value: 'down', icon: 'mdi:thumb-down', label: 'analysis.wordAnalysisVoteDown' },
] as const
</script>

<template>
  <div class="rating-section" role="group" :aria-labelledby="labelId">
    <div class="rating-row">
      <span :id="labelId" class="rating-label">{{ t('analysis.wordAnalysisVote') }}</span>

      <div v-if="status === 'ready' || status === 'loading'" class="rating-pills">
        <KitTooltip v-for="option in options" :key="option.value" :text="t(option.label)">
          <button
            type="button"
            class="rating-pill-btn"
            :aria-label="t(option.label)"
            :aria-pressed="vote === option.value"
            :disabled="status === 'loading' || isSaving"
            @click.stop="emit('vote', option.value)"
          >
            <Icon :icon="option.icon" aria-hidden="true" />
          </button>
        </KitTooltip>
      </div>
    </div>

    <span v-if="status === 'unavailable' || status === 'error'" class="rating-status" role="status">
      {{ t(status === 'unavailable' ? 'analysis.wordAnalysisVoteUnavailable' : 'analysis.wordAnalysisVoteError') }}
    </span>

    <button
      v-if="status === 'ready' && vote === 'down'"
      type="button"
      class="edit-reason-btn"
      :disabled="isSaving"
      @click.stop="emit('editReason')"
    >
      {{ t('analysis.wordAnalysisReasonEdit') }}
    </button>
  </div>
</template>

<style scoped lang="scss">
.rating-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 4px 4px 2px;
}

.rating-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 2px 6px;
}

.rating-label {
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--fg-secondary-color);
  user-select: none;
}

.rating-pills {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--border-primary-color);
  border-radius: 999px;
  background-color: var(--bg-secondary-color);
}

.rating-pill-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--fg-secondary-color);
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    color 0.18s ease,
    transform 0.12s ease;

  svg {
    font-size: 0.95rem;
  }

  &[aria-pressed='true'] {
    background-color: var(--bg-accent-overlay-color);
    color: var(--fg-accent-color);
  }

  &:active:not(:disabled) {
    transform: scale(0.92);
  }

  &:disabled {
    cursor: wait;
    opacity: 0.55;
  }

  &:focus-visible {
    outline: 2px solid var(--fg-accent-color);
    outline-offset: -2px;
  }

  @media (hover: hover) {
    &:hover:not(:disabled, [aria-pressed='true']) {
      background-color: var(--bg-hover-color);
      color: var(--fg-primary-color);
    }
  }
}

.rating-status {
  padding: 2px 6px 4px;
  font-size: 0.75rem;
  line-height: 1.35;
  color: var(--fg-secondary-color);
}

.edit-reason-btn {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--fg-accent-color);
  font: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    opacity 0.18s ease;

  &:disabled {
    cursor: wait;
    opacity: 0.55;
  }

  &:focus-visible {
    outline: 2px solid var(--fg-accent-color);
    outline-offset: -2px;
  }

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background-color: var(--bg-hover-color);
    }
  }
}
</style>
