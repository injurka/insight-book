<script setup lang="ts">
import type { AdminUserDetailedAnalytics } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitBadge, KitPanel } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'

interface Props {
  analytics: AdminUserDetailedAnalytics
}

const props = defineProps<Props>()

const profile = computed(() => props.analytics.profile)
const languages = computed(() => profile.value?.languages ?? [])
const plugins = computed(() => profile.value?.plugins ?? [])
</script>

<template>
  <KitPanel title="Профиль обучения" icon="mdi:compass-outline">
    <template v-if="languages.length" #meta>
      {{ languages.length }} {{ languages.length === 1 ? 'язык' : languages.length < 5 ? 'языка' : 'языков' }}
    </template>

    <div class="sections">
      <div v-if="languages.length" class="block">
        <div class="block-title">
          Изучаемые языки
        </div>
        <div class="lang-grid">
          <div v-for="lang in languages" :key="lang.language" class="lang-card">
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

          <KitBadge
            v-for="plugin in plugins"
            :key="plugin.pluginId"
            :variant="plugin.isEnabled ? 'accent' : 'neutral'"
            size="sm"
            pill
          >
            <Icon icon="mdi:puzzle-outline" />
            <span>{{ plugin.name }}</span>
          </KitBadge>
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

.lang-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.lang-card {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 9px 5px 6px;
  border-radius: 7px;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  min-width: 0;
}

.lang-stat {
  font-size: 12px;
  color: var(--fg-primary-color, #4a443c);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
