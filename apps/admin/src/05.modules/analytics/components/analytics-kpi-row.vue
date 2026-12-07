<script setup lang="ts">
import type { AdminAnalyticsOverview } from '~/01.shared/types/models'
import { KitStatCard } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'
import { formatCost, formatDuration } from '~/03.domain/user'

interface Props {
  summary: AdminAnalyticsOverview['summary']
  periodDays: number
}

const props = defineProps<Props>()

const cards = computed(() => [
  {
    key: 'audience',
    icon: 'mdi:account-check-outline',
    tone: 'accent' as const,
    label: 'DAU / WAU / MAU',
    value: `${props.summary.dau} / ${props.summary.wau} / ${props.summary.mau}`,
    hint: `Активны за 7 дн.: ${props.summary.activeSharePercent}% от ${props.summary.totalUsers}`,
  },
  {
    key: 'time',
    icon: 'mdi:clock-outline',
    tone: 'warning' as const,
    label: `Время на сайте (${props.periodDays} дн.)`,
    value: formatDuration(props.summary.totalActiveSecondsPeriod),
    hint: `В читалке: ${formatDuration(props.summary.totalReadingSecondsPeriod)} · ср./день: ${formatDuration(props.summary.avgDailyActiveSecondsPerActiveUser)}`,
  },
  {
    key: 'learning',
    icon: 'mdi:book-open-page-variant-outline',
    tone: 'accent' as const,
    label: `Обучение (${props.periodDays} дн.)`,
    value: `${props.summary.totalPagesReadPeriod} стр.`,
    hint: `+${props.summary.totalWordsAddedPeriod} слов · ${props.summary.totalWordsReviewedPeriod} повторений`,
  },
  {
    key: 'llm',
    icon: 'mdi:sparkles',
    tone: 'info' as const,
    label: `Расход LLM (${props.periodDays} дн.)`,
    value: formatCost(props.summary.totalLlmCostPeriod),
    hint: 'Оценка по тарифам используемых моделей',
  },
])
</script>

<template>
  <div class="kpi-row">
    <KitStatCard
      v-for="card in cards"
      :key="card.key"
      align="left"
      :icon="card.icon"
      :tone="card.tone"
      :label="card.label"
      :value="card.value"
      :hint="card.hint"
    />
  </div>
</template>

<style scoped>
.kpi-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

@media (max-width: 1180px) {
  .kpi-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .kpi-row {
    grid-template-columns: 1fr;
  }
}
</style>
