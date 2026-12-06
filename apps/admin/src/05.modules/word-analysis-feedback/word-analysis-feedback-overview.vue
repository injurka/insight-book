<script setup lang="ts">
import type { WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { Icon } from '@iconify/vue'
import { computed } from 'vue'
import WordAnalysisFeedbackReasons from './word-analysis-feedback-reasons.vue'

interface Props {
  overview: WordAnalysisFeedbackQueue['overview']
}

const props = defineProps<Props>()

const number = new Intl.NumberFormat('ru-RU')
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 })
const metrics = [
  { key: 'revisions', label: 'Оценённые версии', icon: 'mdi:book-open-page-variant-outline' },
  { key: 'upvotes', label: 'Лайки', icon: 'mdi:thumb-up-outline' },
  { key: 'downvotes', label: 'Дизлайки', icon: 'mdi:thumb-down-outline' },
] as const

const positiveShare = computed(() => {
  const { upvotes, downvotes } = props.overview
  const total = upvotes + downvotes

  return total ? upvotes / total : null
})
</script>

<template>
  <section class="overview" aria-labelledby="feedback-overview">
    <header>
      <h2 id="feedback-overview">
        Сводка по всем версиям
      </h2>
      <p>Учитываются сохранённые оценки, включая оценки прошлых версий.</p>
    </header>

    <dl class="metrics">
      <div
        v-for="metric in metrics"
        :key="metric.key"
        class="metric"
        :class="metric.key"
      >
        <dt><Icon :icon="metric.icon" aria-hidden="true" /> {{ metric.label }}</dt>
        <dd>{{ number.format(overview[metric.key]) }}</dd>
      </div>
      <div class="metric">
        <dt>Доля лайков</dt>
        <dd>
          {{ positiveShare === null ? '—' : percent.format(positiveShare) }}
          <div v-if="positiveShare !== null" class="ratio" aria-hidden="true">
            <span :style="{ width: `${positiveShare * 100}%` }" />
          </div>
        </dd>
      </div>
    </dl>
    <WordAnalysisFeedbackReasons :reasons="overview.reasons" :downvotes="overview.downvotes" />
  </section>
</template>

<style scoped>
h2,
p,
dl,
dd {
  margin: 0;
}

h2 {
  font-size: 1.15rem;
}

p {
  margin-top: 4px;
  color: var(--fg-secondary-color);
  font-size: 0.875rem;
}

.metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
  gap: 10px;
  margin-top: 12px;
}

.metric {
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 12px;
  background: var(--bg-secondary-color);
}

dt {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.875rem;
  color: var(--fg-secondary-color);
}

dt svg {
  flex: none;
  font-size: 1.1em;
}

dd {
  margin-top: 5px;
  font-size: 1.65rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.upvotes svg {
  color: var(--fg-accent-color);
}

.downvotes svg {
  color: var(--fg-error-color);
}

.ratio {
  height: 5px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--fg-error-color);
}

.ratio span {
  display: block;
  height: 100%;
  background: var(--fg-accent-color);
}
</style>
