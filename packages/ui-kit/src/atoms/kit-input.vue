<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, useAttrs, useTemplateRef } from 'vue'

export interface Props {
  modelValue?: string | number | null
  type?: string
  placeholder?: string
  disabled?: boolean
  icon?: string
  clearable?: boolean
  size?: 'sm' | 'md'
}

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  type: 'text',
  placeholder: '',
  disabled: false,
  icon: undefined,
  clearable: false,
  size: 'md',
})
const emit = defineEmits<{
  'update:modelValue': [value: string]
  'clear': []
}>()

const attrs = useAttrs()
const inputEl = useTemplateRef<HTMLInputElement>('inputEl')

const wrapperAttrs = computed(() => {
  const { class: className, style } = attrs

  return { class: className, style }
})
const inputAttrs = computed(() => {
  const rest: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(attrs)) {
    if (key !== 'class' && key !== 'style')
      rest[key] = value
  }

  return rest
})
const hasValue = computed(() => String(props.modelValue ?? '').length > 0)

function onInput(event: Event) {
  const target = event.target as HTMLInputElement
  emit('update:modelValue', target.value)
}
function handleClear() {
  emit('update:modelValue', '')
  emit('clear')
  inputEl.value?.focus()
}
</script>

<template>
  <div
    class="input-wrap"
    :class="[
      size,
      {
        'has-icon': !!icon,
        'has-clear': clearable && hasValue && !disabled,
        'is-disabled': disabled,
      },
    ]"
    v-bind="wrapperAttrs"
  >
    <Icon v-if="icon" :icon="icon" class="leading-icon" />
    <input
      ref="inputEl"
      class="field"
      :value="props.modelValue ?? ''"
      :type="type"
      :placeholder="placeholder"
      :disabled="disabled"
      v-bind="inputAttrs"
      @input="onInput"
    >
    <button
      v-if="clearable && hasValue && !disabled"
      type="button"
      class="clear-btn"
      aria-label="Очистить"
      @click="handleClear"
    >
      <Icon icon="mdi:close" />
    </button>
  </div>
</template>

<style scoped>
.input-wrap {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
}

.field {
  width: 100%;
  min-width: 0;
  padding: 0 12px;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 7px;
  background-color: var(--bg-primary-color, #f3efe9);
  color: var(--fg-primary-color, #4a443c);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.4;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.md .field {
  min-height: 38px;
}

.sm .field {
  min-height: 32px;
  font-size: 13px;
  padding: 0 10px;
}

.has-icon .field {
  padding-left: 34px;
}

.has-clear .field {
  padding-right: 32px;
}

.field::placeholder {
  color: var(--fg-tertiary-color, #a79c8e);
}

.field:focus {
  outline: none;
  border-color: var(--border-focus-color, #4b8266);
  box-shadow: 0 0 0 2px var(--bg-accent-overlay-color, rgba(75, 130, 102, 0.2));
}

.field:disabled {
  background-color: var(--bg-disabled-color, #e8e2d9);
  color: var(--fg-disabled-color, #8e867b);
  cursor: not-allowed;
}

.leading-icon {
  position: absolute;
  left: 10px;
  font-size: 17px;
  color: var(--fg-secondary-color, #8e867b);
  pointer-events: none;
}

.clear-btn {
  position: absolute;
  right: 6px;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--fg-secondary-color, #8e867b);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}

.clear-btn:hover {
  background-color: var(--bg-hover-color, #d9d1c7);
  color: var(--fg-primary-color, #4a443c);
}
</style>
