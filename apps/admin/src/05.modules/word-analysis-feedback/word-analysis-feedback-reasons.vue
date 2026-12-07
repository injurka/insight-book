<script setup lang="ts">
import type { WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { KitEmpty, KitPanel } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'

interface Props {
  reasons: WordAnalysisFeedbackQueue['overview']['reasons']
  downvotes: number
  compact?: boolean
}

const props = defineProps<Props>()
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
  <div v-if="compact" class="reasons-compact">
    <h3 class="compact-title">
      Причины дизлайков
    </h3>
    <ul v-if="downvotes" class="reasons-list">
      <li v-for="{ label, count } in rows" :key="label" class="reason">
        <span>{{ label }}</span>
        <span class="count">{{ number.format(count) }}</span>
      </li>
    </ul>
  </div>

  <KitPanel v-else title="Причины дизлайков" icon="mdi:comment-alert-outline">
    <KitEmpty
      v-if="!downvotes"
      compact
      icon="mdi:thumb-up-outline"
      title="Дизлайков пока нет"
    />
    <ul v-else class="reasons-list">
      <li v-for="{ label, count } in rows" :key="label" class="reason">
        <span>{{ label }}</span>
        <span class="count">
          {{ number.format(count) }}
          <span class="share">{{ percent.format(count / downvotes) }}</span>
        </span>
        <div class="track" aria-hidden="true">
          <span :style="{ width: `${100 * count / downvotes}%` }" />
        </div>
      </li>
    </ul>
  </KitPanel>
</template>

<style scoped>
.reasons-compact {
  padding: 12px 14px;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 8px;
  background: var(--bg-primary-color, #f3efe9);
}

.compact-title {
  margin: 0 0 8px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
}

.reasons-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: 10px 24px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.reason {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: baseline;
  gap: 4px 8px;
  font-size: 13px;
  color: var(--fg-primary-color, #4a443c);
}

.count {
  display: flex;
  gap: 8px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.share {
  color: var(--fg-secondary-color, #8e867b);
  font-weight: 400;
}

.track {
  grid-column: 1 / -1;
  height: 5px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--bg-primary-color, #f3efe9);
}

.track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--fg-error-color, #c46d6d);
}
</style>
