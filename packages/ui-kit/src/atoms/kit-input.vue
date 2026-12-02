<script setup lang="ts">
export interface Props {
  modelValue?: string | number | null
  type?: string
  placeholder?: string
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  type: 'text',
  placeholder: '',
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

function onInput(event: Event) {
  const target = event.target as HTMLInputElement
  emit('update:modelValue', target.value)
}
</script>

<template>
  <input
    class="kit-input"
    :value="props.modelValue ?? ''"
    :type="type"
    :placeholder="placeholder"
    :disabled="disabled"
    v-bind="$attrs"
    @input="onInput"
  >
</template>

<style scoped>
.kit-input {
  width: 100%;
  min-height: 40px;
  padding: 8px 12px;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 6px;
  background-color: var(--bg-primary-color, #f3efe9);
  color: var(--fg-primary-color, #4a443c);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.4;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.kit-input::placeholder {
  color: var(--fg-tertiary-color, #a79c8e);
}

.kit-input:focus {
  outline: none;
  border-color: var(--border-focus-color, #4b8266);
  box-shadow: 0 0 0 2px var(--bg-accent-overlay-color, rgba(75, 130, 102, 0.2));
}

.kit-input:disabled {
  background-color: var(--bg-disabled-color, #e8e2d9);
  color: var(--fg-disabled-color, #8e867b);
  cursor: not-allowed;
}
</style>
