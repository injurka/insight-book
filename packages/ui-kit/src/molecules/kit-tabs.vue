<script setup lang="ts" generic="T extends string | number">
import { Icon } from '@iconify/vue'
import { useTemplateRef } from 'vue'

export interface TabItem<V extends string | number = string | number> {
  value: V
  label: string
  icon?: string
  count?: number | string
  disabled?: boolean
}

export interface Props<V extends string | number = string | number> {
  modelValue: V
  items: ReadonlyArray<TabItem<V>>
  variant?: 'tabs' | 'segmented'
  size?: 'sm' | 'md'
  surface?: 'default' | 'inset'
  ariaLabel?: string
}

const props = withDefaults(defineProps<Props<T>>(), {
  variant: 'tabs',
  size: 'md',
  surface: 'default',
  ariaLabel: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: T]
}>()

const listEl = useTemplateRef<HTMLDivElement>('listEl')

function select(item: TabItem<T>) {
  if (item.disabled || item.value === props.modelValue)
    return

  emit('update:modelValue', item.value)
}

function handleKeydown(event: KeyboardEvent, index: number) {
  const enabledIndices = props.items
    .map((item, i) => (item.disabled ? -1 : i))
    .filter(i => i >= 0)

  if (enabledIndices.length < 2)
    return

  const currentPos = enabledIndices.indexOf(index)
  let nextPos = currentPos

  if (event.key === 'ArrowRight')
    nextPos = (currentPos + 1) % enabledIndices.length
  else if (event.key === 'ArrowLeft')
    nextPos = (currentPos - 1 + enabledIndices.length) % enabledIndices.length
  else if (event.key === 'Home')
    nextPos = 0
  else if (event.key === 'End')
    nextPos = enabledIndices.length - 1
  else
    return

  event.preventDefault()
  const targetIndex = enabledIndices[nextPos]
  const targetItem = props.items[targetIndex]

  if (targetItem) {
    select(targetItem)
    const buttons = listEl.value?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    buttons?.[targetIndex]?.focus()
  }
}
</script>

<template>
  <div
    ref="listEl"
    class="tab-bar"
    :class="[`variant-${variant}`, size, `surface-${surface}`]"
    role="tablist"
    :aria-label="ariaLabel"
  >
    <button
      v-for="(item, index) in items"
      :key="String(item.value)"
      type="button"
      role="tab"
      class="tab"
      :class="{ active: modelValue === item.value }"
      :aria-selected="modelValue === item.value"
      :tabindex="modelValue === item.value ? 0 : -1"
      :disabled="item.disabled"
      @click="select(item)"
      @keydown="handleKeydown($event, index)"
    >
      <Icon v-if="item.icon" :icon="item.icon" class="icon" />
      <span class="label">{{ item.label }}</span>
      <span v-if="item.count !== undefined" class="count">
        {{ item.count }}
      </span>
    </button>
  </div>
</template>

<style scoped>
.tab-bar {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  user-select: none;
  max-width: 100%;
}

.surface-default {
  background-color: var(--bg-secondary-color, #e8e2d9);
}

.surface-inset {
  background-color: var(--bg-primary-color, #f3efe9);
}

.md {
  padding: 4px;
  gap: 4px;
  border-radius: 10px;
}

.sm {
  padding: 3px;
  gap: 2px;
  border-radius: 8px;
}

.tab {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--fg-secondary-color, #8e867b);
  font-family: inherit;
  font-weight: 500;
  line-height: 1.25;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    box-shadow 0.15s ease;
}

.md .tab {
  min-height: 34px;
  padding: 6px 14px;
  font-size: 13.5px;
  border-radius: 7px;
}

.sm .tab {
  min-height: 30px;
  padding: 5px 11px;
  font-size: 12.5px;
  border-radius: 6px;
}

.tab:hover:not(.active):not(:disabled) {
  color: var(--fg-primary-color, #4a443c);
}

.tab:focus-visible {
  outline: 2px solid var(--border-focus-color, #4b8266);
  outline-offset: 1px;
}

.tab:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.variant-tabs.surface-default .tab.active {
  background-color: var(--bg-primary-color, #f3efe9);
  color: var(--fg-primary-color, #4a443c);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(74, 68, 60, 0.1);
}

.variant-tabs.surface-inset .tab.active {
  background-color: var(--bg-secondary-color, #e8e2d9);
  color: var(--fg-primary-color, #4a443c);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(74, 68, 60, 0.08);
}

.variant-tabs .tab.active .icon {
  color: var(--fg-accent-color, #4b8266);
}

.variant-segmented .tab.active {
  background-color: var(--fg-accent-color, #4b8266);
  color: var(--fg-inverted-color, #f3efe9);
  font-weight: 600;
  box-shadow: none;
}

.variant-segmented .tab.active .icon {
  color: inherit;
}

.variant-segmented .tab.active .count {
  background-color: rgba(255, 255, 255, 0.22);
  color: var(--fg-inverted-color, #f3efe9);
}

.icon {
  font-size: 17px;
  flex-shrink: 0;
}

.sm .icon {
  font-size: 15px;
}

.count {
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  padding: 1px 7px;
  border-radius: 999px;
  background-color: var(--bg-accent-color, #e3eae6);
  color: var(--fg-accent-color, #4b8266);
}
</style>
