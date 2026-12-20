<script setup lang="ts">
import type { AiReport } from '@injurka/insight-book-contracts'
import { KitPanel } from '@injurka/insight-book-ui-kit'
import { computed, ref } from 'vue'
import { formatCost } from '~/03.domain/user'

interface Props { points: AiReport['trend'], metric: 'cost' | 'active' }
const props = defineProps<Props>()
const selected = ref<number>()
const max = computed(() => Math.max(...props.points.map(p => p[props.metric]), 0))
const current = computed(() => props.points[selected.value ?? -1] ?? props.points.at(-1))
function value(n: number) {
  return props.metric === 'cost' ? formatCost(n) : n.toLocaleString('ru-RU')
}
function date(d: string) {
  return new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}
function move(step: number) {
  selected.value = Math.max(0, Math.min(props.points.length - 1, (selected.value ?? props.points.length - 1) + step))
}
</script>

<template>
  <KitPanel :title="metric === 'cost' ? 'Расходы на AI' : 'Активные пользователи'" :subtitle="`По дням · ${points.length} дн. · UTC`">
    <template v-if="current" #meta>
      <span aria-live="polite">{{ date(current.date) }} · <b>{{ value(current[metric]) }}</b></span>
    </template>
    <div v-if="points.length" class="plot" :class="{ bronze: metric === 'cost' }">
      <span>{{ value(max) }}</span>
      <div
        class="bars"
        tabindex="0"
        role="slider"
        :aria-label="metric === 'cost' ? 'Расходы по дням' : 'Аудитория по дням'"
        :aria-valuemin="1"
        :aria-valuemax="points.length"
        :aria-valuenow="(selected ?? points.length - 1) + 1"
        :aria-valuetext="current ? `${date(current.date)} ${value(current[metric])}` : ''"
        @keydown.left.prevent="move(-1)"
        @keydown.right.prevent="move(1)"
        @pointerleave="selected = undefined"
      >
        <div
          v-for="(p, i) in points"
          :key="p.date"
          class="column"
          :class="{ current: p === current }"
          @pointerenter="selected = i"
          @pointerdown="selected = i"
        >
          <div :style="{ height: `${max ? p[metric] / max * 100 : 0}%` }" />
        </div>
      </div>
      <div class="labels">
        <span v-for="idx in [0, Math.floor(points.length / 2), points.length - 1]" :key="idx">{{ date(points[idx].date) }}</span>
      </div>
    </div>
  </KitPanel>
</template>

<style scoped>
.plot {
  --ink: #34735b;
  color: var(--fg-secondary-color);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}
.bronze {
  --ink: #986327;
}
.bars {
  display: flex;
  height: 138px;
  margin: 6px 0 9px;
  border-bottom: 1px solid var(--border-primary-color);
  background: repeating-linear-gradient(to top, transparent 0 33px, #83756324 33px 34px);
}
.column {
  display: flex;
  flex: 1;
  align-items: end;
  justify-content: center;
  cursor: crosshair;
}
.column > div {
  width: 75%;
  background: var(--ink);
  opacity: 0.64;
  border-radius: 3px 3px 0 0;
}
.column.current {
  background: #695a4210;
}
.column.current > div {
  opacity: 1;
}
.labels {
  display: flex;
  justify-content: space-between;
}
</style>
