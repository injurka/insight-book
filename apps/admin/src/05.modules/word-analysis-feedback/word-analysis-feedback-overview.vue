<script setup lang="ts">
import type { WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { KitStatCard } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'
import WordAnalysisFeedbackReasons from './word-analysis-feedback-reasons.vue'

interface Props {
  history: boolean
  overview: WordAnalysisFeedbackQueue['overview']
}

const props = defineProps<Props>()

const number = new Intl.NumberFormat('ru-RU')
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 })

const positiveShare = computed(() => {
  const { upvotes, downvotes } = props.overview
  const total = upvotes + downvotes

  return total ? upvotes / total : null
})
</script>

<template>
  <section class="overview" aria-labelledby="feedback-overview">
    <h2 id="feedback-overview" class="title">
      {{ history ? 'Оценки прошлых версий' : 'Актуальные оценки' }}
    </h2>

    <div class="metrics">
      <KitStatCard
        align="left"
        icon="mdi:book-open-page-variant-outline"
        tone="info"
        label="Оценённые версии"
        :value="number.format(overview.revisions)"
      />
      <KitStatCard
        align="left"
        icon="mdi:thumb-up-outline"
        tone="accent"
        label="Лайки"
        :value="number.format(overview.upvotes)"
      />
      <KitStatCard
        align="left"
        icon="mdi:thumb-down-outline"
        tone="danger"
        label="Дизлайки"
        :value="number.format(overview.downvotes)"
      />
      <KitStatCard
        align="left"
        icon="mdi:percent-outline"
        tone="default"
        label="Доля лайков"
        :value="positiveShare === null ? '—' : percent.format(positiveShare)"
      >
        <div v-if="positiveShare !== null" class="ratio" aria-hidden="true">
          <span :style="{ width: `${positiveShare * 100}%` }" />
        </div>
      </KitStatCard>
    </div>

    <WordAnalysisFeedbackReasons :reasons="overview.reasons" :downvotes="overview.downvotes" />
  </section>
</template>

<style scoped>
.overview {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
}

.metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 1020px) {
  .metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 560px) {
  .metrics {
    grid-template-columns: 1fr;
  }
}

.ratio {
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--fg-error-color, #c46d6d);
}

.ratio span {
  display: block;
  height: 100%;
  background: var(--fg-accent-color, #4b8266);
}
</style>
