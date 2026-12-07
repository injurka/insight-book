<script setup lang="ts" generic="T extends string | number">
import { Icon } from '@iconify/vue'

export interface ChipItem<V extends string | number = string | number> {
  value: V
  label: string
  icon?: string
  iconColor?: string
  count?: number | string
  disabled?: boolean
}

export interface Props<V extends string | number = string | number> {
  modelValue: V | null
  items: ReadonlyArray<ChipItem<V>>
  surface?: 'default' | 'inset'
  toggleable?: boolean
  emptyValue?: V
  ariaLabel?: string
}

const props = withDefaults(defineProps<Props<T>>(), {
  surface: 'default',
  toggleable: false,
  emptyValue: undefined,
  ariaLabel: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: T]
}>()

function isActive(value: T): boolean {
  return props.modelValue === value
}

function handleClick(item: ChipItem<T>) {
  if (item.disabled)
    return

  if (props.toggleable && isActive(item.value) && props.emptyValue !== undefined) {
    emit('update:modelValue', props.emptyValue)

    return
  }

  emit('update:modelValue', item.value)
}
</script>

<template>
  <div
    class="chip-group"
    :class="`surface-${surface}`"
    role="group"
    :aria-label="ariaLabel"
  >
    <button
      v-for="item in items"
      :key="String(item.value)"
      type="button"
      class="chip"
      :class="{ active: isActive(item.value) }"
      :aria-pressed="isActive(item.value)"
      :disabled="item.disabled"
      @click="handleClick(item)"
    >
      <Icon
        v-if="item.icon"
        :icon="item.icon"
        class="icon"
        :style="item.iconColor && !isActive(item.value) ? { color: item.iconColor } : undefined"
      />
      <span class="label">{{ item.label }}</span>
      <span v-if="item.count !== undefined" class="count">
        {{ item.count }}
      </span>
    </button>
  </div>
</template>

<style scoped>
.chip-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.chip {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  color: var(--fg-secondary-color, #8e867b);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.surface-default .chip {
  background-color: var(--bg-secondary-color, #e8e2d9);
}

.surface-inset .chip {
  background-color: var(--bg-primary-color, #f3efe9);
}

.chip:hover:not(.active):not(:disabled) {
  background-color: var(--bg-hover-color, #d9d1c7);
  border-color: var(--border-primary-color, #c7c0b6);
  color: var(--fg-primary-color, #4a443c);
}

.chip:focus-visible {
  outline: 2px solid var(--border-focus-color, #4b8266);
  outline-offset: 2px;
}

.chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.chip.active {
  background-color: var(--fg-accent-color, #4b8266);
  border-color: var(--fg-accent-color, #4b8266);
  color: var(--fg-inverted-color, #f3efe9);
  font-weight: 600;
}

.chip.active:hover:not(:disabled) {
  background-color: var(--bg-action-hover-color, #5a9c7b);
  border-color: var(--bg-action-hover-color, #5a9c7b);
}

.icon {
  font-size: 15px;
  flex-shrink: 0;
}

.count {
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  padding: 1px 6px;
  border-radius: 999px;
  background-color: var(--bg-tertiary-color, #d9d1c7);
  color: var(--fg-secondary-color, #8e867b);
}

.chip.active .count {
  background-color: rgba(255, 255, 255, 0.22);
  color: var(--fg-inverted-color, #f3efe9);
}
</style>
