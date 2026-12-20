<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { KitBtn, KitError, KitPageHeader, KitPanel, KitSkeleton, KitStatCard } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useReport } from '~/01.shared/composables/use-report'
import { useQueues } from '~/01.shared/store/queues.store'
import { formatCost, formatRelativeTime } from '~/03.domain/user'
import ReportTrend from '~/05.modules/reports/report-trend.vue'

const { admin, reports } = useRepos()
const queues = useQueues()
const { data: ai, load: loadAi, error: aiError, loading } = useReport(() => reports.ai(30))
const { data: attention, load: loadAttention, error: attentionError } = useReport(reports.attention)
const { data: feed, load: loadFeed, error: feedError } = useReport(() => admin.listAnalyticsEvents({ limit: 7 }))
const today = computed(() => ai.value?.trend.at(-1))
const delta = computed(() => {
  if (!ai.value)
    return ''

  const diff = (today.value?.active ?? 0) - (ai.value.trend.at(-2)?.active ?? 0)

  return `${(diff > 0 ? '+' : '') + diff} к итогам вчерашнего дня`
})
const pending = computed(() => [
  { label: 'Книги на модерации', to: '/books/pending', icon: 'mdi:book-open-variant', count: queues.stats?.pendingBooks },
  { label: 'Плагины на модерации', to: '/plugins/pending', icon: 'mdi:puzzle', count: queues.stats?.pendingPlugins },
  { label: 'Разборы с дизлайками', to: '/word-analysis-feedback?filter=reported', icon: 'mdi:thumb-down-outline', count: queues.reported },
  { label: 'Достигли дневного лимита', to: '/limits', icon: 'mdi:gauge', count: attention.value?.limitCount },
])
function refresh() {
  void queues.refresh()
  void loadAi()
  void loadAttention()
  void loadFeed()
}
</script>

<template>
  <div class="report-page">
    <KitPageHeader title="Обзор" :subtitle="`Сегодня, ${new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })} · UTC`">
      <template #actions>
        <KitBtn
          variant="outline"
          size="sm"
          :loading="loading"
          @click="refresh"
        >
          <Icon icon="mdi:refresh" />Обновить
        </KitBtn>
      </template>
    </KitPageHeader>
    <KitError v-if="queues.error || aiError || attentionError || feedError" message="Часть данных недоступна. Попробуйте обновить сводку." />
    <div class="report-kpis">
      <RouterLink to="/analytics"><KitStatCard
        align="left"
        label="Активны сегодня"
        :value="today?.active ?? '—'"
        :hint="delta"
        tone="accent"
        icon="mdi:account-group"
      /></RouterLink>
      <RouterLink to="/users?sort=createdAt"><KitStatCard
        align="left"
        label="Регистрации сегодня"
        :value="attention?.registrations ?? '—'"
        :hint="`Всего пользователей · ${queues.stats?.totalUsers ?? '—'}`"
        tone="info"
        icon="mdi:account-plus-outline"
      /></RouterLink>
      <RouterLink to="/ai"><KitStatCard
        align="left"
        label="AI с начала месяца"
        :value="ai ? formatCost(ai.monthCost) : '—'"
        :hint="ai?.unpriced.length ? 'Часть моделей без цены' : ai ? `Прогноз · ${formatCost(ai.forecast)}` : ''"
        tone="warning"
        icon="mdi:wallet-outline"
      /></RouterLink>
      <RouterLink to="/ai#providers"><KitStatCard
        align="left"
        label="Ошибки AI сегодня"
        :value="ai?.measuredSince ? today?.errors ?? 0 : '—'"
        :hint="ai?.measuredSince ? 'Все попытки провайдеров' : 'Нет измерений'"
        :tone="today?.errors ? 'danger' : 'accent'"
        icon="mdi:alert-circle-outline"
      /></RouterLink>
    </div>
    <div v-if="ai" class="report-pair">
      <ReportTrend :points="ai.trend" metric="active" />
      <ReportTrend :points="ai.trend" metric="cost" />
    </div>
    <KitSkeleton v-else-if="loading" height="250px" />
    <div class="report-pair">
      <KitPanel title="Требуют внимания" icon="mdi:inbox-outline">
        <RouterLink
          v-for="row in pending"
          :key="row.to"
          :to="row.to"
          class="entry"
        >
          <Icon :icon="row.icon" /><span>{{ row.label }}</span><b :class="{ hot: row.count }">{{ row.count ?? '—' }}</b><Icon icon="mdi:chevron-right" />
        </RouterLink>
        <div class="summary">
          <RouterLink to="/books/public">Всего книг · {{ queues.stats?.totalBooks ?? '—' }}</RouterLink><RouterLink to="/audit">Журнал действий →</RouterLink>
        </div>
      </KitPanel>
      <KitPanel title="Последние действия" icon="mdi:history">
        <template #actions>
          <RouterLink to="/analytics?view=events">Все события →</RouterLink>
        </template>
        <RouterLink
          v-for="item in feed?.data"
          :key="item.id"
          class="entry feed"
          :to="`/users/${item.userId}?tab=events`"
        >
          <span><strong>{{ item.username }}</strong> · {{ item.label }}</span><time>{{ formatRelativeTime(item.createdAt) }}</time>
        </RouterLink>
        <span v-if="feed && !feed.total">Событий пока нет.</span>
        <KitError v-if="feedError" :message="feedError" />
      </KitPanel>
    </div>
  </div>
</template>

<style scoped>
.entry,
.summary {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 0;
  border-bottom: 1px solid var(--border-secondary-color);
  font-size: 14px;
  color: var(--fg-primary-color);
}
.summary {
  border: 0;
  justify-content: space-between;
  flex-wrap: wrap;
}
.entry:hover {
  color: var(--fg-accent-color);
}
.entry span {
  flex: 1;
  overflow-wrap: anywhere;
}
.entry svg {
  font-size: 20px;
}
.entry b {
  min-width: 28px;
  padding: 4px;
  text-align: center;
  border-radius: 8px;
  background: var(--bg-primary-color);
}
.hot {
  color: #82430d;
  background: #f8dfb8 !important;
}
.feed {
  padding: 9px 0;
  font-size: 13px;
}
.feed strong {
  color: var(--fg-accent-color);
}
time {
  font-size: 12px;
  color: var(--fg-secondary-color);
}
</style>
