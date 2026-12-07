<script setup lang="ts">
import type { FeatureAdoptionItem } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitPanel } from '@injurka/insight-book-ui-kit'

interface Props {
  items: FeatureAdoptionItem[]
  totalUsers: number
}

defineProps<Props>()

const featureIcons: Record<FeatureAdoptionItem['key'], string> = {
  reader: 'mdi:book-open-variant',
  ai: 'mdi:sparkles',
  dictionary: 'mdi:book-alphabet',
  srs: 'mdi:cards-outline',
  highlights: 'mdi:marker',
  quizzes: 'mdi:help-circle-outline',
  plugins: 'mdi:puzzle-outline',
  push: 'mdi:bell-outline',
}
</script>

<template>
  <KitPanel
    title="Использование функций"
    subtitle="Сколько пользователей хотя бы раз попробовали каждую возможность"
    icon="mdi:compass-outline"
  >
    <div class="list">
      <div
        v-for="item in items"
        :key="item.key"
        class="row"
      >
        <div class="row-top">
          <span class="name">
            <Icon :icon="featureIcons[item.key]" class="icon" />
            <span>{{ item.label }}</span>
          </span>
          <span class="stats">
            <strong>{{ item.usersCount }}</strong> / {{ totalUsers }} ({{ item.percentOfTotal }}%)
          </span>
        </div>
        <div class="track">
          <div
            class="fill"
            :style="{ width: `${Math.max(item.percentOfTotal, item.usersCount > 0 ? 3 : 0)}%` }"
          />
        </div>
      </div>
    </div>
  </KitPanel>
</template>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
}

.name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 500;
  color: var(--fg-primary-color, #4a443c);
}

.icon {
  font-size: 16px;
  color: var(--fg-secondary-color, #8e867b);
}

.stats {
  font-size: 12px;
  color: var(--fg-secondary-color, #8e867b);
}

.stats strong {
  color: var(--fg-primary-color, #4a443c);
}

.track {
  height: 7px;
  border-radius: 999px;
  background: var(--bg-primary-color, #f3efe9);
  overflow: hidden;
}

.fill {
  height: 100%;
  border-radius: 999px;
  background: var(--fg-highlight-color, #c2a14d);
  transition: width 0.3s ease;
}
</style>
