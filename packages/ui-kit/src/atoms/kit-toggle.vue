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
    class="kit-toggle"
    :class="{ 'kit-toggle--checked': modelValue }"
    :aria-checked="modelValue"
    :aria-label="label"
    :disabled="disabled"
    @click="toggle"
  >
    <span class="kit-toggle__thumb" />
  </button>
</template>

<style scoped>
.kit-toggle {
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

.kit-toggle:focus-visible {
  outline: 2px solid var(--border-focus-color, #4b8266);
  outline-offset: 2px;
}

.kit-toggle:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.kit-toggle--checked {
  background-color: var(--fg-accent-color, #4b8266);
  border-color: var(--fg-accent-color, #4b8266);
}

.kit-toggle__thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background-color: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22);
  transform: translateX(0);
  transition: transform 0.18s ease;
}

.kit-toggle--checked .kit-toggle__thumb {
  transform: translateX(18px);
}
</style>
