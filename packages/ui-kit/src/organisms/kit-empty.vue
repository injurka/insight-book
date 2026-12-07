<script setup lang="ts">
import { Icon } from '@iconify/vue'

export interface Props {
  title: string
  description?: string
  icon?: string
  compact?: boolean
}

withDefaults(defineProps<Props>(), {
  description: undefined,
  icon: 'mdi:inbox-outline',
  compact: false,
})
</script>

<template>
  <div class="empty" :class="{ compact }" role="status">
    <Icon v-if="icon" :icon="icon" class="icon" />
    <p class="title">
      {{ title }}
    </p>
    <p v-if="description" class="description">
      {{ description }}
    </p>
    <div v-if="$slots.default" class="actions">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 40px 20px;
  border: 1px dashed var(--border-primary-color, #c7c0b6);
  border-radius: 10px;
  background-color: var(--bg-primary-color, #f3efe9);
  text-align: center;
  color: var(--fg-secondary-color, #8e867b);
}

.compact {
  padding: 20px 14px;
  border-style: solid;
  border-color: var(--border-secondary-color, #d9d1c7);
}

.icon {
  font-size: 28px;
  color: var(--fg-tertiary-color, #a79c8e);
}

.compact .icon {
  font-size: 22px;
}

.title {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--fg-secondary-color, #8e867b);
}

.compact .title {
  font-size: 13px;
}

.description {
  margin: 0;
  max-width: 460px;
  font-size: 12.5px;
  color: var(--fg-tertiary-color, #a79c8e);
  line-height: 1.4;
}

.actions {
  margin-top: 6px;
}
</style>
