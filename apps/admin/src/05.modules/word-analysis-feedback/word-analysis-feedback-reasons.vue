<script setup lang="ts">
import type { WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { computed, useId } from 'vue'

interface Props {
  reasons: WordAnalysisFeedbackQueue['overview']['reasons']
  downvotes: number
  compact?: boolean
}

const props = defineProps<Props>()
const heading = useId()
const number = new Intl.NumberFormat('ru-RU')
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 })
const rows = computed(() => {
  const { meaning, pronunciation, explanation } = props.reasons

  return [
    { label: 'Не тот смысл', count: meaning },
    { label: 'Ошибка в произношении', count: pronunciation },
    { label: 'Непонятное объяснение', count: explanation },
    { label: 'Без причины', count: props.downvotes - meaning - pronunciation - explanation },
  ]
})
</script>

<template>
  <section class="reasons" :class="{ 'reasons--compact': compact }" :aria-labelledby="heading">
    <h3 :id="heading">
      Причины дизлайков
    </h3>
    <p v-if="!downvotes">
      Дизлайков пока нет.
    </p>
    <ul v-else>
      <li v-for="{ label, count } in rows" :key="label" class="reason">
        <span>{{ label }}</span>
        <span class="count">
          {{ number.format(count) }}
          <span v-if="!compact" class="share">{{ percent.format(count / downvotes) }}</span>
        </span>
        <div v-if="!compact" class="track" aria-hidden="true">
          <span :style="{ width: `${100 * count / downvotes}%` }" />
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.reasons {
  margin-top: 12px;
  padding: 14px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 12px;
  background: var(--bg-primary-color);
}

.reasons--compact {
  margin: 0;
}

h3,
p,
ul {
  margin: 0;
}

h3 {
  font-size: 0.9375rem;
}

p {
  margin-top: 6px;
  color: var(--fg-secondary-color);
  font-size: 0.875rem;
}

ul {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: 10px 24px;
  margin-top: 10px;
  padding: 0;
  list-style: none;
}

.reason {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: baseline;
  gap: 4px 8px;
  font-size: 0.8125rem;
}

.count {
  display: flex;
  gap: 8px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.share {
  color: var(--fg-secondary-color);
  font-weight: 400;
}

.track {
  grid-column: 1 / -1;
  height: 5px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--bg-secondary-color);
}

.track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--fg-error-color);
}
</style>
