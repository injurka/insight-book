<script setup lang="ts">
import { Icon } from '@iconify/vue'
import KitBadge from '../atoms/kit-badge.vue'
import KitBtn from '../atoms/kit-btn.vue'

export interface Props {
  title: string
  icon?: string
  subtitle?: string
  count?: number | string
  backLabel?: string
}

defineProps<Props>()

const emit = defineEmits<{
  back: []
}>()
</script>

<template>
  <header class="page-header">
    <div class="left">
      <div v-if="backLabel || $slots.back" class="back">
        <slot name="back">
          <KitBtn variant="ghost" size="sm" @click="emit('back')">
            <Icon icon="mdi:arrow-left" />
            <span>{{ backLabel }}</span>
          </KitBtn>
        </slot>
      </div>

      <div class="title-row">
        <Icon v-if="icon" :icon="icon" class="icon" />
        <h1 class="title">
          {{ title }}
        </h1>
        <KitBadge v-if="count !== undefined" variant="neutral" pill>
          {{ count }}
        </KitBadge>
      </div>

      <p v-if="subtitle" class="subtitle">
        {{ subtitle }}
      </p>
    </div>

    <div v-if="$slots.actions" class="actions">
      <slot name="actions" />
    </div>
  </header>
</template>

<style scoped>
.page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px 16px;
  flex-wrap: wrap;
}

.left {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.back {
  margin-bottom: 4px;
  margin-left: -10px;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.icon {
  font-size: 26px;
  color: var(--fg-accent-color, #4b8266);
  flex-shrink: 0;
}

.title {
  font-size: 24px;
  font-weight: 600;
  line-height: 1.25;
  color: var(--fg-primary-color, #4a443c);
  margin: 0;
}

.subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 1.4;
  color: var(--fg-secondary-color, #8e867b);
}

.actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  flex-shrink: 0;
}
</style>
