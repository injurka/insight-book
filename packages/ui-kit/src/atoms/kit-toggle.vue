<script setup lang="ts">
export interface Props {
  modelValue?: boolean
  disabled?: boolean
  label?: string
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: false,
  disabled: false,
  label: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

function toggle() {
  if (props.disabled)
    return

  emit('update:modelValue', !props.modelValue)
}
</script>

<template>
  <button
    type="button"
    role="switch"
    class="toggle"
    :class="{ checked: modelValue }"
    :aria-checked="modelValue"
    :aria-label="label"
    :disabled="disabled"
    @click="toggle"
  >
    <span class="thumb" />
  </button>
</template>

<style scoped>
.toggle {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 40px;
  height: 22px;
  padding: 2px;
  border: 1px solid var(--border-primary-color, #c7c0b6);
  border-radius: 999px;
  background-color: var(--bg-tertiary-color, #d9d1c7);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 0.18s ease,
    border-color 0.18s ease;
}

.toggle:focus-visible {
  outline: 2px solid var(--border-focus-color, #4b8266);
  outline-offset: 2px;
}

.toggle:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.checked {
  background-color: var(--fg-accent-color, #4b8266);
  border-color: var(--fg-accent-color, #4b8266);
}

.thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background-color: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22);
  transform: translateX(0);
  transition: transform 0.18s ease;
}

.checked .thumb {
  transform: translateX(18px);
}
</style>
