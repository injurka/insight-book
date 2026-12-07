<script setup lang="ts">
import { Icon } from '@iconify/vue'

export interface Props {
  value: string | number
  label: string
  hint?: string
  icon?: string
  tone?: 'default' | 'accent' | 'warning' | 'danger' | 'info'
  align?: 'center' | 'left'
  valueColor?: string
}

withDefaults(defineProps<Props>(), {
  hint: undefined,
  icon: undefined,
  tone: 'default',
  align: 'center',
  valueColor: undefined,
})
</script>

<template>
  <article class="stat-card" :class="[`align-${align}`, `tone-${tone}`]">
    <template v-if="align === 'left'">
      <div class="top">
        <span class="label">{{ label }}</span>
        <span v-if="icon" class="icon-wrap">
          <Icon :icon="icon" class="icon" />
        </span>
      </div>
      <div class="value" :style="valueColor ? { color: valueColor } : undefined">
        {{ value }}
      </div>
      <div v-if="hint" class="hint">
        {{ hint }}
      </div>
      <slot />
    </template>

    <template v-else>
      <div class="value" :style="valueColor ? { color: valueColor } : undefined">
        {{ value }}
      </div>
      <div class="label">
        {{ label }}
      </div>
      <div v-if="hint" class="hint">
        {{ hint }}
      </div>
      <slot />
    </template>
  </article>
</template>

<style scoped>
.stat-card {
  background: var(--bg-secondary-color, #e8e2d9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 10px;
  box-sizing: border-box;
  min-width: 0;
}

.align-center {
  padding: 20px;
  text-align: center;
  flex: 1 1 200px;
  min-width: 200px;
}

.align-left {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.icon-wrap {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: var(--bg-primary-color, #f3efe9);
  color: var(--fg-secondary-color, #8e867b);
}

.icon {
  font-size: 17px;
}

.value {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
  letter-spacing: -0.3px;
}

.align-center .value {
  font-size: 32px;
  line-height: 38px;
  color: var(--fg-highlight-color, #c2a14d);
}

.align-left .value {
  font-size: 26px;
  color: var(--fg-primary-color, #4a443c);
}

.label {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
  color: var(--fg-secondary-color, #8e867b);
}

.align-center .label {
  margin-top: 4px;
}

.hint {
  font-size: 12px;
  color: var(--fg-secondary-color, #8e867b);
  line-height: 1.4;
}

.tone-accent .icon-wrap {
  background: var(--bg-success-color, #e4eee6);
  color: var(--fg-accent-color, #4b8266);
}

.tone-accent .value {
  color: var(--fg-accent-color, #4b8266);
}

.tone-warning .icon-wrap {
  background: var(--bg-warning-color, #fcf4dd);
  color: var(--fg-warning-color, #b38f2b);
}

.tone-warning .value {
  color: var(--fg-warning-color, #b38f2b);
}

.tone-danger .icon-wrap {
  background: var(--bg-error-color, #f5e3e3);
  color: var(--fg-error-color, #c46d6d);
}

.tone-danger .value {
  color: var(--fg-error-color, #c46d6d);
}

.tone-info .icon-wrap {
  background: var(--bg-info-color, #e0e7ee);
  color: var(--fg-info-color, #617a94);
}
</style>
