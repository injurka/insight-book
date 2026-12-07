<script setup lang="ts">
import type { TabItem } from '@injurka/insight-book-ui-kit'
import type { AnalyticsDailyPoint } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitPanel, KitTabs } from '@injurka/insight-book-ui-kit'
import { computed, ref } from 'vue'
import { formatDuration } from '~/03.domain/user'

type TrendMetric = 'activeUsers' | 'activeSeconds' | 'actions'
interface Props {
  points: AnalyticsDailyPoint[]
}

const props = defineProps<Props>()

const metric = ref<TrendMetric>('activeUsers')
const hoveredIndex = ref<number | null>(null)
const metricTabs: TabItem<TrendMetric>[] = [
  { value: 'activeUsers', label: 'Активные юзеры' },
  { value: 'activeSeconds', label: 'Время на сайте' },
  { value: 'actions', label: 'Страницы и слова' },
]

const maxValue = computed(() => {
  let max = 0

  for (const p of props.points) {
    const v = getPointValue(p, metric.value)

    if (v > max)
      max = v
  }

  return max
})
const bars = computed(() =>
  props.points.map((point, index) => {
    const val = getPointValue(point, metric.value)
    const heightPercent = maxValue.value > 0 ? Math.max((val / maxValue.value) * 100, val > 0 ? 4 : 0) : 0

    return {
      index,
      point,
      value: val,
      heightPercent,
    }
  }))
const activePoint = computed(() => {
  if (hoveredIndex.value !== null && props.points[hoveredIndex.value])
    return props.points[hoveredIndex.value]

  return props.points.length ? props.points[props.points.length - 1] : null
})
const axisLabels = computed(() => {
  const len = props.points.length

  if (len === 0)
    return []

  if (len <= 7)
    return props.points.map(p => formatShortDate(p.date))

  const idxs = [0, Math.floor((len - 1) * 0.33), Math.floor((len - 1) * 0.66), len - 1]

  return idxs.map(i => formatShortDate(props.points[i].date))
})

function getPointValue(p: AnalyticsDailyPoint, m: TrendMetric): number {
  if (m === 'activeUsers')
    return p.activeUsers

  if (m === 'activeSeconds')
    return p.activeSeconds

  return p.pagesRead + p.wordsAdded + p.wordsReviewed
}
function formatShortDate(dateStr: string): string {
  const [, m, d] = dateStr.split('-')

  return `${d}.${m}`
}
</script>

<template>
  <KitPanel
    title="Динамика по дням"
    subtitle="Наведите на столбец, чтобы увидеть детали дня"
    icon="mdi:chart-bar"
  >
    <template #actions>
      <KitTabs
        v-model="metric"
        :items="metricTabs"
        size="sm"
        surface="inset"
        aria-label="Метрика графика"
      />
    </template>

    <div class="trend-body">
      <div v-if="activePoint" class="inspector">
        <span class="inspector-date">{{ formatShortDate(activePoint.date) }}</span>
        <span class="inspector-item">
          <Icon icon="mdi:account-check-outline" />
          {{ activePoint.activeUsers }} акт.
        </span>
        <span class="inspector-item">
          <Icon icon="mdi:clock-outline" />
          {{ formatDuration(activePoint.activeSeconds) }}
        </span>
        <span class="inspector-item">
          <Icon icon="mdi:book-open-page-variant-outline" />
          {{ activePoint.pagesRead }} стр.
        </span>
        <span class="inspector-item">
          <Icon icon="mdi:cards-outline" />
          +{{ activePoint.wordsAdded }} / {{ activePoint.wordsReviewed }} повт.
        </span>
        <span v-if="activePoint.newUsers > 0" class="inspector-item accent">
          <Icon icon="mdi:account-plus-outline" />
          +{{ activePoint.newUsers }} нов.
        </span>
      </div>

      <div class="chart" @mouseleave="hoveredIndex = null">
        <div
          v-for="bar in bars"
          :key="bar.point.date"
          class="bar-col"
          :class="{ hovered: hoveredIndex === bar.index }"
          @mouseenter="hoveredIndex = bar.index"
        >
          <div
            class="bar"
            :class="{
              empty: bar.value === 0,
              gold: metric === 'activeSeconds',
            }"
            :style="{ height: `${bar.heightPercent}%` }"
          />
        </div>
      </div>

      <div class="axis">
        <span v-for="(label, idx) in axisLabels" :key="`${label}-${idx}`">
          {{ label }}
        </span>
      </div>
    </div>
  </KitPanel>
</template>

<style scoped>
.trend-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.inspector {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  padding: 9px 14px;
  border-radius: 8px;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  font-size: 12.5px;
  color: var(--fg-primary-color, #4a443c);
}

.inspector-date {
  font-weight: 700;
  color: var(--fg-accent-color, #4b8266);
  padding-right: 4px;
  border-right: 1px solid var(--border-primary-color, #c7c0b6);
}

.inspector-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--fg-secondary-color, #8e867b);
}

.inspector-item.accent {
  color: var(--fg-accent-color, #4b8266);
  font-weight: 600;
}

.chart {
  height: 170px;
  display: flex;
  align-items: flex-end;
  gap: 3px;
  padding: 12px 6px 0;
  border-bottom: 1px solid var(--border-primary-color, #c7c0b6);
  background: linear-gradient(
    to top,
    transparent 0%,
    transparent 33%,
    rgba(199, 192, 182, 0.25) 33%,
    rgba(199, 192, 182, 0.25) 33.6%,
    transparent 33.6%,
    transparent 66%,
    rgba(199, 192, 182, 0.25) 66%,
    rgba(199, 192, 182, 0.25) 66.6%,
    transparent 66.6%
  );
}

.bar-col {
  flex: 1 1 0;
  min-width: 3px;
  height: 100%;
  display: flex;
  align-items: flex-end;
  cursor: pointer;
  border-radius: 4px 4px 0 0;
  transition: background 0.12s;
}

.bar-col.hovered {
  background: rgba(75, 130, 102, 0.1);
}

.bar {
  width: 100%;
  border-radius: 4px 4px 0 0;
  background: var(--fg-accent-color, #4b8266);
  transition:
    height 0.25s ease,
    opacity 0.15s;
}

.bar.gold {
  background: var(--fg-highlight-color, #c2a14d);
}

.bar.empty {
  height: 2px !important;
  background: var(--border-primary-color, #c7c0b6);
  opacity: 0.45;
}

.axis {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--fg-secondary-color, #8e867b);
  padding: 0 4px;
}
</style>
