<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, ref } from 'vue'

export interface Props {
  title: string
  hint?: string
  modelValue?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  hint: undefined,
  modelValue: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const internalOpen = ref(false)

const isOpen = computed({
  get: () => (props.modelValue !== undefined ? props.modelValue : internalOpen.value),
  set: (value: boolean) => {
    internalOpen.value = value
    emit('update:modelValue', value)
  },
})

function toggle() {
  isOpen.value = !isOpen.value
}
</script>

<template>
  <div class="collapsible" :class="{ open: isOpen }">
    <button
      type="button"
      class="trigger"
      :aria-expanded="isOpen"
      @click="toggle"
    >
      <Icon
        :icon="isOpen ? 'mdi:chevron-down' : 'mdi:chevron-right'"
        class="chevron"
      />
      <span class="title">{{ title }}</span>
      <span v-if="hint" class="hint">{{ hint }}</span>
    </button>
    <div v-if="isOpen" class="body">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.collapsible {
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 8px;
  background-color: var(--bg-primary-color, #f3efe9);
  overflow: hidden;
  margin-bottom: 16px;
}

.trigger {
  appearance: none;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  background: transparent;
  border: none;
  cursor: pointer;
  font-family: inherit;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--fg-primary-color, #4a443c);
  text-align: left;
  transition: background-color 0.15s ease;
}

.trigger:hover {
  background-color: var(--bg-hover-color, #d9d1c7);
}

.trigger:focus-visible {
  outline: 2px solid var(--border-focus-color, #4b8266);
  outline-offset: -2px;
}

.chevron {
  font-size: 18px;
  color: var(--fg-secondary-color, #8e867b);
  flex-shrink: 0;
}

.hint {
  margin-left: auto;
  font-size: 12px;
  font-weight: 400;
  color: var(--fg-secondary-color, #8e867b);
}

.body {
  padding: 14px 14px 0;
  border-top: 1px solid var(--border-secondary-color, #d9d1c7);
}
</style>
