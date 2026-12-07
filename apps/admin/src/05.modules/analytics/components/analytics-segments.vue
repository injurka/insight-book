<script setup lang="ts">
import type { AnalyticsSegmentsSummary, UserLifecycleSegment } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitPanel } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'
import { SEGMENT_META } from '~/03.domain/user'

interface Props {
  segments: AnalyticsSegmentsSummary
  totalUsers: number
}

const props = defineProps<Props>()

const items = computed(() => {
  const entries: Array<{ key: UserLifecycleSegment, count: number }> = [
    { key: 'active', count: props.segments.active },
    { key: 'cooling', count: props.segments.cooling },
    { key: 'inactive', count: props.segments.inactive },
    { key: 'never_activated', count: props.segments.neverActivated },
  ]

  return entries.map((entry) => {
    const meta = SEGMENT_META[entry.key]
    const percent = props.totalUsers > 0 ? Math.round((entry.count / props.totalUsers) * 100) : 0

    return {
      ...entry,
      ...meta,
      percent,
    }
  })
})
</script>

<template>
  <KitPanel
    title="Сегменты аудитории"
    subtitle="Кликните по сегменту, чтобы открыть список этих пользователей"
    icon="mdi:account-details-outline"
  >
    <div class="segments-body">
      <div class="bar" role="img" aria-label="Распределение пользователей по сегментам">
        <div
          v-for="item in items"
          :key="item.key"
          class="bar-chunk"
          :style="{ width: `${item.percent}%`, backgroundColor: item.color }"
          :title="`${item.label}: ${item.count} (${item.percent}%)`"
        />
      </div>

      <div class="grid">
        <RouterLink
          v-for="item in items"
          :key="item.key"
          :to="{ name: 'users', query: { segment: item.key } }"
          class="tile"
        >
          <div class="tile-top">
            <span class="dot" :style="{ backgroundColor: item.color }" />
            <span class="tile-label">{{ item.label }}</span>
            <Icon icon="mdi:chevron-right" class="arrow" />
          </div>
          <div class="nums">
            <span class="count">{{ item.count }}</span>
            <span class="pct">{{ item.percent }}%</span>
          </div>
          <p class="desc">
            {{ item.description }}
          </p>
        </RouterLink>
      </div>
    </div>
  </KitPanel>
</template>

<style scoped>
.segments-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.bar {
  display: flex;
  height: 12px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  gap: 2px;
}

.bar-chunk {
  height: 100%;
  transition: width 0.35s ease;
}

.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 640px) {
  .grid {
    grid-template-columns: 1fr;
  }
}

.tile {
  text-decoration: none;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 8px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition:
    border-color 0.15s,
    transform 0.15s;
}

.tile:hover {
  border-color: var(--border-accent-color, #5a9c7b);
  transform: translateY(-1px);
}

.tile-top {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex-shrink: 0;
}

.tile-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
}

.arrow {
  margin-left: auto;
  color: var(--fg-secondary-color, #8e867b);
  font-size: 16px;
}

.nums {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.count {
  font-size: 24px;
  font-weight: 700;
  color: var(--fg-primary-color, #4a443c);
  line-height: 1.1;
}

.pct {
  font-size: 13px;
  font-weight: 600;
  color: var(--fg-secondary-color, #8e867b);
}

.desc {
  font-size: 11.5px;
  color: var(--fg-secondary-color, #8e867b);
  margin: 0;
  line-height: 1.35;
}
</style>
