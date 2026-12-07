<script setup lang="ts">
import { Icon } from '@iconify/vue'

export interface Props {
  title: string
  subtitle?: string
  icon?: string
  iconColor?: string
}

defineProps<Props>()
</script>

<template>
  <section class="panel">
    <header class="head">
      <div class="title-group">
        <Icon
          v-if="icon"
          :icon="icon"
          class="icon"
          :style="iconColor ? { color: iconColor } : undefined"
        />
        <div class="headings">
          <h2 class="title">
            {{ title }}
          </h2>
          <p v-if="subtitle" class="subtitle">
            {{ subtitle }}
          </p>
        </div>
      </div>
      <div v-if="$slots.meta || $slots.actions" class="right">
        <div v-if="$slots.meta" class="meta">
          <slot name="meta" />
        </div>
        <div v-if="$slots.actions" class="actions">
          <slot name="actions" />
        </div>
      </div>
    </header>
    <div class="body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.panel {
  background: var(--bg-secondary-color, #e8e2d9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 10px;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.title-group {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  min-width: 0;
}

.icon {
  font-size: 20px;
  color: var(--fg-accent-color, #4b8266);
  margin-top: 1px;
  flex-shrink: 0;
}

.headings {
  min-width: 0;
}

.title {
  font-size: 15.5px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--fg-primary-color, #4a443c);
  margin: 0;
}

.subtitle {
  font-size: 12px;
  line-height: 1.35;
  color: var(--fg-secondary-color, #8e867b);
  margin: 3px 0 0;
}

.right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.meta {
  font-size: 12px;
  color: var(--fg-secondary-color, #8e867b);
}

.actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.body {
  min-width: 0;
}
</style>
