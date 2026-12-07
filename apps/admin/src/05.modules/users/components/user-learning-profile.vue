<script setup lang="ts">
import type { AdminUserDetailedAnalytics } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitBadge, KitPanel } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'
import { formatDuration } from '~/03.domain/user'

interface Props {
  analytics: AdminUserDetailedAnalytics
}

const props = defineProps<Props>()

const profile = computed(() => props.analytics.profile)
const languages = computed(() => profile.value?.languages ?? [])
const plugins = computed(() => profile.value?.plugins ?? [])
const avgDayText = computed(() => {
  const sec = profile.value?.avgActiveDaySeconds ?? 0

  return sec > 0 ? formatDuration(sec) : '—'
})
</script>

<template>
  <KitPanel title="Профиль и ритм" icon="mdi:compass-outline">
    <div class="sections">
      <div class="rhythm-grid">
        <div class="rhythm-card">
          <div class="rhythm-val">
            {{ analytics.currentStreak }} дн.
          </div>
          <div class="rhythm-label">
            Текущий стрик
          </div>
        </div>

        <div class="rhythm-card">
          <div class="rhythm-val">
            {{ analytics.longestStreak }} дн.
          </div>
          <div class="rhythm-label">
            Рекорд стрика
          </div>
        </div>

        <div class="rhythm-card">
          <div class="rhythm-val">
            {{ avgDayText }}
          </div>
          <div class="rhythm-label">
            В среднем / день
          </div>
        </div>
      </div>

      <div v-if="languages.length" class="block">
        <div class="block-title">
          Изучаемые языки
        </div>
        <div class="lang-list">
          <div v-for="lang in languages" :key="lang.language" class="lang-row">
            <KitBadge variant="neutral" size="sm">
              {{ lang.language.toUpperCase() }}
            </KitBadge>
            <span class="lang-stat">
              {{ lang.booksCount }} кн. · {{ lang.wordsCount.toLocaleString('ru-RU') }} сл.
            </span>
          </div>
        </div>
      </div>

      <div class="block">
        <div class="block-title">
          Среда и плагины
        </div>
        <div class="badges">
          <KitBadge :variant="analytics.totals.pushEnabled ? 'success' : 'neutral'" size="sm" pill>
            <Icon :icon="analytics.totals.pushEnabled ? 'mdi:bell-ring-outline' : 'mdi:bell-off-outline'" />
            <span>Push {{ analytics.totals.pushEnabled ? 'вкл' : 'выкл' }}</span>
          </KitBadge>

          <KitBadge :variant="profile?.hasCustomLlm ? 'accent' : 'neutral'" size="sm" pill>
            <Icon icon="mdi:key-outline" />
            <span>{{ profile?.hasCustomLlm ? 'Свой LLM' : 'Системный LLM' }}</span>
          </KitBadge>

          <KitBadge
            v-if="profile?.pwaInstalled"
            variant="info"
            size="sm"
            pill
          >
            <Icon icon="mdi:cellphone-arrow-down" />
            <span>PWA</span>
          </KitBadge>
        </div>

        <div v-if="plugins.length" class="plugin-list">
          <KitBadge
            v-for="plugin in plugins"
            :key="plugin.pluginId"
            :variant="plugin.isEnabled ? 'accent' : 'neutral'"
            size="sm"
          >
            <Icon icon="mdi:puzzle-outline" />
            <span>{{ plugin.name }}</span>
          </KitBadge>
        </div>
        <div v-else class="empty-note">
          Плагины не установлены
        </div>
      </div>
    </div>
  </KitPanel>
</template>

<style scoped>
.sections {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rhythm-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.rhythm-card {
  padding: 8px 10px;
  border-radius: 7px;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
}

.rhythm-val {
  font-size: 14px;
  font-weight: 700;
  color: var(--fg-primary-color, #4a443c);
  font-variant-numeric: tabular-nums;
}

.rhythm-label {
  font-size: 11px;
  color: var(--fg-secondary-color, #8e867b);
  margin-top: 1px;
}

.block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.block-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--fg-secondary-color, #8e867b);
}

.lang-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.lang-row {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px 3px 4px;
  border-radius: 6px;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
}

.lang-stat {
  font-size: 11.5px;
  color: var(--fg-primary-color, #4a443c);
  font-variant-numeric: tabular-nums;
}

.badges,
.plugin-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.empty-note {
  font-size: 11.5px;
  color: var(--fg-secondary-color, #8e867b);
}
</style>
