<script setup lang="ts">
import type { AdminUserDetailedAnalytics } from '~/01.shared/types/models'
import { KitPanel } from '@injurka/insight-book-ui-kit'
import UserActivityHeatmap from './components/user-activity-heatmap.vue'
import UserAiUsage from './components/user-ai-usage.vue'
import UserFunnelSteps from './components/user-funnel-steps.vue'
import UserLearningProfile from './components/user-learning-profile.vue'
import UserLearningTotals from './components/user-learning-totals.vue'
import UserRecentBooks from './components/user-recent-books.vue'

interface Props {
  analytics: AdminUserDetailedAnalytics
}

defineProps<Props>()
const emit = defineEmits<{
  selectDate: [date: string]
}>()
</script>

<template>
  <div class="activity">
    <UserLearningTotals :totals="analytics.totals" />

    <div class="split wide-left">
      <KitPanel title="Карта активности" icon="mdi:calendar-month-outline">
        <template #meta>
          {{ analytics.activeDaysLast30 }} акт. дн. за 30 дн. · стрик {{ analytics.currentStreak }} дн. (макс {{ analytics.longestStreak }})
        </template>
        <UserActivityHeatmap
          :days="analytics.heatmap"
          @select-date="emit('selectDate', $event)"
        />
      </KitPanel>

      <div class="side-stack">
        <UserFunnelSteps :steps="analytics.funnelSteps" />
        <UserLearningProfile :analytics="analytics" />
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

.side-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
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
