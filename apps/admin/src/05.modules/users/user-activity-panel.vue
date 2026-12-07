<script setup lang="ts">
import type { AdminUserDetailedAnalytics } from '~/01.shared/types/models'
import { KitPanel } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'
import { formatDuration } from '~/03.domain/user'
import UserActivityHeatmap from './components/user-activity-heatmap.vue'
import UserAiUsage from './components/user-ai-usage.vue'
import UserFunnelSteps from './components/user-funnel-steps.vue'
import UserLearningProfile from './components/user-learning-profile.vue'
import UserLearningTotals from './components/user-learning-totals.vue'
import UserRecentBooks from './components/user-recent-books.vue'

interface Props {
  analytics: AdminUserDetailedAnalytics
}

const props = defineProps<Props>()
const emit = defineEmits<{
  selectDate: [date: string]
}>()

const heatmapMeta = computed(() => {
  const base = `${props.analytics.activeDaysLast30} акт. дн. за 30 дн.`
  const avgSec = props.analytics.profile?.avgActiveDaySeconds ?? 0

  return avgSec > 0 ? `${base} · ~${formatDuration(avgSec)} / день` : base
})
</script>

<template>
  <div class="activity">
    <UserLearningTotals :totals="analytics.totals" />

    <div class="split wide-left">
      <KitPanel title="Карта активности" icon="mdi:calendar-month-outline" class="heatmap-panel">
        <template #meta>
          {{ heatmapMeta }}
        </template>
        <UserActivityHeatmap
          :days="analytics.heatmap"
          @select-date="emit('selectDate', $event)"
        />
      </KitPanel>

      <div class="side-stack">
        <UserFunnelSteps :steps="analytics.funnelSteps" />
        <UserLearningProfile :analytics="analytics" class="side-fill" />
      </div>
    </div>

    <div class="split">
      <UserRecentBooks :books="analytics.recentBooks" />
      <UserAiUsage :llm="analytics.llm" />
    </div>
  </div>
</template>

<style scoped>
.activity {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.split {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.wide-left {
  align-items: stretch;
}

.heatmap-panel :deep(.body) {
  flex: 1;
  display: flex;
  flex-direction: column;
}

.side-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.side-fill {
  flex: 1;
}

@container (min-width: 820px) {
  .split {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .wide-left {
    grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr);
  }
}
</style>
