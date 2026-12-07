<script setup lang="ts">
import type { AdminAnalyticsOverview, DashboardStats } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitPageHeader, KitSkeleton, KitStatCard } from '@injurka/insight-book-ui-kit'
import { onMounted, ref } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { formatDuration } from '~/03.domain/user'
import AnalyticsFunnel from '~/05.modules/analytics/components/analytics-funnel.vue'
import AnalyticsSegments from '~/05.modules/analytics/components/analytics-segments.vue'

const { admin } = useRepos()

const stats = ref<DashboardStats | null>(null)
const analytics = ref<AdminAnalyticsOverview | null>(null)
const loading = ref(true)

onMounted(async () => {
  try {
    const [statsRes, analyticsRes] = await Promise.allSettled([
      admin.stats(),
      admin.analyticsOverview(7),
    ])

    if (statsRes.status === 'fulfilled')
      stats.value = statsRes.value

    if (analyticsRes.status === 'fulfilled')
      analytics.value = analyticsRes.value
  }
  finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="dashboard">
    <KitPageHeader title="Дашборд" icon="mdi:view-dashboard" />

    <div v-if="loading" class="stats-grid">
      <KitSkeleton type="stat-card" :count="4" />
    </div>

    <div v-else-if="stats" class="stats-grid">
      <KitStatCard :value="stats.totalUsers" label="Всего пользователей" />
      <KitStatCard :value="stats.totalBooks" label="Всего книг" />
      <KitStatCard :value="stats.pendingBooks" label="Книг на модерации" tone="warning" />
      <KitStatCard :value="stats.pendingPlugins" label="Плагинов на модерации" tone="warning" />
    </div>

    <div class="quick-links">
      <RouterLink to="/analytics" class="quick-link accent">
        <Icon icon="mdi:chart-areaspline" class="quick-link-icon" />
        <span>Продуктовая аналитика</span>
      </RouterLink>
      <RouterLink to="/users" class="quick-link">
        <Icon icon="mdi:account-group" class="quick-link-icon" />
        <span>Управление пользователями</span>
      </RouterLink>
      <RouterLink to="/books/pending" class="quick-link">
        <Icon icon="mdi:book-open-variant" class="quick-link-icon" />
        <span>Модерация книг</span>
      </RouterLink>
      <RouterLink to="/plugins/pending" class="quick-link">
        <Icon icon="mdi:puzzle" class="quick-link-icon" />
        <span>Модерация плагинов</span>
      </RouterLink>
      <RouterLink to="/plugins" class="quick-link">
        <Icon icon="mdi:puzzle-outline" class="quick-link-icon" />
        <span>Каталог плагинов</span>
      </RouterLink>
    </div>

    <section v-if="analytics" class="pulse">
      <div class="pulse-strip">
        <div class="pulse-metric">
          <span class="pulse-label">DAU / WAU / MAU</span>
          <span class="pulse-val">
            {{ analytics.summary.dau }} / {{ analytics.summary.wau }} / {{ analytics.summary.mau }}
          </span>
        </div>
        <div class="pulse-metric">
          <span class="pulse-label">Активны за 7 дней</span>
          <span class="pulse-val sage">
            {{ analytics.summary.activeSharePercent }}%
          </span>
        </div>
        <div class="pulse-metric">
          <span class="pulse-label">Время за 7 дней</span>
          <span class="pulse-val">
            {{ formatDuration(analytics.summary.totalActiveSecondsPeriod) }}
          </span>
        </div>
        <div class="pulse-metric">
          <span class="pulse-label">Прочитано за 7 дней</span>
          <span class="pulse-val">
            {{ analytics.summary.totalPagesReadPeriod }} стр.
          </span>
        </div>
        <RouterLink to="/analytics" class="pulse-more">
          Подробно
          <Icon icon="mdi:arrow-right" />
        </RouterLink>
      </div>

      <div class="pulse-grid">
        <AnalyticsFunnel :steps="analytics.funnel" compact>
          <template #header-action>
            <RouterLink to="/analytics" class="pulse-link">
              Открыть аналитику
            </RouterLink>
          </template>
        </AnalyticsFunnel>
        <AnalyticsSegments :segments="analytics.segments" :total-users="analytics.summary.totalUsers" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.dashboard {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.stats-grid {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}

.quick-links {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
}

.quick-link {
  text-decoration: none;
  color: var(--fg-primary-color, #4a443c);
  font-size: 15px;
  font-weight: 500;
  background: var(--bg-secondary-color, #e8e2d9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 10px;
  padding: 16px 20px;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 210px;
  transition:
    border-color 0.15s,
    transform 0.15s;
}

.quick-link.accent {
  background: var(--bg-accent-color, #e3eae6);
  border-color: var(--border-success-color, #7dae94);
}

.quick-link:hover {
  border-color: var(--border-accent-color, #5a9c7b);
  transform: translateY(-1px);
}

.quick-link-icon {
  font-size: 22px;
  color: var(--fg-accent-color, #4b8266);
  flex-shrink: 0;
}

.pulse {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.pulse-strip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 24px;
  padding: 16px 22px;
  background: var(--bg-secondary-color, #e8e2d9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 10px;
}

.pulse-metric {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.pulse-label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--fg-secondary-color, #8e867b);
}

.pulse-val {
  font-size: 18px;
  font-weight: 700;
  color: var(--fg-primary-color, #4a443c);
}

.pulse-val.sage {
  color: var(--fg-accent-color, #4b8266);
}

.pulse-more {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--fg-accent-color, #4b8266);
  text-decoration: none;
}

.pulse-more:hover {
  text-decoration: underline;
}

.pulse-grid {
  display: grid;
  grid-template-columns: 1.15fr 0.85fr;
  gap: 18px;
  align-items: start;
}

@media (max-width: 1100px) {
  .pulse-grid {
    grid-template-columns: 1fr;
  }
}

.pulse-link {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--fg-accent-color, #4b8266);
  text-decoration: none;
}

.pulse-link:hover {
  text-decoration: underline;
}
</style>
