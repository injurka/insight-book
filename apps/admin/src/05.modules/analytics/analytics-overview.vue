<script setup lang="ts">
import type { TabItem } from '@injurka/insight-book-ui-kit'
import type { AdminAnalyticsOverview, AdminEventsOverview } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitBtn, KitError, KitPageHeader, KitSkeleton, KitTabs } from '@injurka/insight-book-ui-kit'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useRepos } from '~/00.plugins/di'
import { useListQuery } from '~/01.shared/composables/use-list-query'
import AnalyticsEventFunnel from './components/analytics-event-funnel.vue'
import AnalyticsEventStream from './components/analytics-event-stream.vue'
import AnalyticsEventsBreakdown from './components/analytics-events-breakdown.vue'
import AnalyticsFeatureAdoption from './components/analytics-feature-adoption.vue'
import AnalyticsFunnel from './components/analytics-funnel.vue'
import AnalyticsKpiRow from './components/analytics-kpi-row.vue'
import AnalyticsSegments from './components/analytics-segments.vue'
import AnalyticsTopUsers from './components/analytics-top-users.vue'
import AnalyticsTrendChart from './components/analytics-trend-chart.vue'

type AnalyticsViewTab = 'audience' | 'events'
type PeriodDays = 7 | 30 | 90

const query = useListQuery()
const { admin } = useRepos()
const route = useRoute()
let latest = 0

const activeView = ref<AnalyticsViewTab>(route.query.view === 'events' ? 'events' : 'audience')
const periodDays = ref<PeriodDays>(query.read('days') === '7' ? 7 : query.read('days') === '90' ? 90 : 30)
const data = ref<AdminAnalyticsOverview | null>(null)
const eventsOverview = ref<AdminEventsOverview | null>(null)
const selectedStreamEvent = ref<string>(query.read('event') || 'all')
const loading = ref(true)
const error = ref('')

const periodOptions: TabItem<PeriodDays>[] = [
  { value: 7, label: '7 дней' },
  { value: 30, label: '30 дней' },
  { value: 90, label: '90 дней' },
]

const viewTabs = computed<TabItem<AnalyticsViewTab>[]>(() => [
  { value: 'audience', label: 'Обзор аудитории', icon: 'mdi:account-group-outline' },
  {
    value: 'events',
    label: 'События и воронки',
    icon: 'mdi:lightning-bolt-outline',
    count: eventsOverview.value ? eventsOverview.value.totalPeriodEvents.toLocaleString('ru-RU') : undefined,
  },
])

watch(() => route.query.view, (val) => {
  activeView.value = val === 'events' ? 'events' : 'audience'
})

async function load() {
  const id = ++latest
  loading.value = true
  error.value = ''

  try {
    const [overviewRes, eventsRes] = await Promise.all([
      admin.analyticsOverview(periodDays.value),
      admin.analyticsEventsOverview(periodDays.value),
    ])

    if (id !== latest)
      return

    data.value = overviewRes
    eventsOverview.value = eventsRes
  }
  catch (e: unknown) {
    if (id !== latest)
      return

    error.value = (e as Error).message || 'Не удалось загрузить аналитику'
  }
  finally {
    if (id === latest)
      loading.value = false
  }
}
function selectView(view: AnalyticsViewTab) {
  if (activeView.value === view)
    return

  activeView.value = view
  query.merge({ view, days: periodDays.value })
}
function selectPeriod(days: PeriodDays) {
  if (periodDays.value === days)
    return

  query.replace({ ...route.query, days, page: undefined })
  periodDays.value = days
  load()
}
function onSelectEventFromBreakdown(eventName: string) {
  selectedStreamEvent.value = eventName
}

onMounted(() => load())
</script>

<template>
  <div class="analytics-page">
    <KitPageHeader
      title="Продуктовая аналитика"
      subtitle="Аудитория, удержание, время на сайте и живой поток ключевых продуктовых событий"
      icon="mdi:chart-areaspline"
    >
      <template #actions>
        <KitTabs
          :model-value="periodDays"
          :items="periodOptions"
          variant="segmented"
          size="sm"
          aria-label="Период аналитики"
          @update:model-value="selectPeriod"
        />

        <KitBtn
          variant="outline"
          icon
          :loading="loading"
          title="Обновить"
          aria-label="Обновить"
          @click="load"
        >
          <Icon icon="mdi:refresh" />
        </KitBtn>
      </template>
    </KitPageHeader>

    <div class="tabs-row">
      <KitTabs
        :model-value="activeView"
        :items="viewTabs"
        aria-label="Разделы аналитики"
        @update:model-value="selectView"
      />
    </div>

    <KitError v-if="error" :message="error" />

    <div v-if="loading && !data" class="skeletons">
      <div class="skeleton-row">
        <KitSkeleton
          v-for="i in 4"
          :key="i"
          height="112px"
          border-radius="10px"
        />
      </div>
      <div class="skeleton-two">
        <KitSkeleton height="310px" border-radius="10px" />
        <KitSkeleton height="310px" border-radius="10px" />
      </div>
      <KitSkeleton height="260px" border-radius="10px" />
    </div>

    <template v-else-if="activeView === 'audience' && data">
      <AnalyticsKpiRow :summary="data.summary" :period-days="data.periodDays" />

      <div class="grid-two">
        <AnalyticsFunnel :steps="data.funnel" />
        <AnalyticsSegments :segments="data.segments" :total-users="data.summary.totalUsers" />
      </div>

      <div class="grid-trend">
        <AnalyticsTrendChart :points="data.dailyTrend" />
        <AnalyticsFeatureAdoption :items="data.featureAdoption" :total-users="data.summary.totalUsers" />
      </div>

      <AnalyticsTopUsers :users="data.topUsers" :period-days="data.periodDays" />
    </template>

    <template v-else-if="activeView === 'events' && eventsOverview">
      <AnalyticsEventFunnel
        :catalog="eventsOverview.catalog"
        :period-days="periodDays"
      />

      <AnalyticsEventsBreakdown
        :overview="eventsOverview"
        @cleaned="load"
        @select-event="onSelectEventFromBreakdown"
      />

      <AnalyticsEventStream
        :catalog="eventsOverview.catalog"
        :period-days="periodDays"
        :selected-event-filter="selectedStreamEvent"
        @filter="selectedStreamEvent = $event"
      />
    </template>
  </div>
</template>

<style scoped>
.analytics-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.tabs-row {
  display: flex;
  align-items: center;
}

.grid-two {
  display: grid;
  grid-template-columns: 1.15fr 0.85fr;
  gap: 18px;
  align-items: start;
}

.grid-trend {
  display: grid;
  grid-template-columns: 1.35fr 0.65fr;
  gap: 18px;
  align-items: start;
}

@media (max-width: 1120px) {
  .grid-two,
  .grid-trend {
    grid-template-columns: 1fr;
  }
}

.skeletons {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.skeleton-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

.skeleton-two {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
}
</style>
