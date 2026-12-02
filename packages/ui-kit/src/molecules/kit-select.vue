<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

export interface SelectOption {
  value: string | number
  label: string
}

export interface Props {
  modelValue?: string | number | null
  options: SelectOption[]
  placeholder?: string
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  placeholder: '',
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const rootEl = useTemplateRef<HTMLDivElement>('rootEl')
const isOpen = ref(false)

const selectedLabel = computed(() => {
  const current = String(props.modelValue ?? '')
  const matched = props.options.find(opt => String(opt.value) === current)

  return matched ? matched.label : props.placeholder
})

const hasSelection = computed(() => {
  const current = String(props.modelValue ?? '')

  return props.options.some(opt => String(opt.value) === current)
})

function toggleOpen() {
  if (props.disabled)
    return

  isOpen.value = !isOpen.value
}

function close() {
  isOpen.value = false
}

function selectOption(option: SelectOption) {
  emit('update:modelValue', String(option.value))
  close()
}

function handleDocumentClick(event: MouseEvent) {
  if (!isOpen.value)
    return

  const target = event.target as Node | null

  if (rootEl.value && target && !rootEl.value.contains(target))
    close()
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isOpen.value)
    close()
}

onMounted(() => {
  document.addEventListener('click', handleDocumentClick)
  document.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleDocumentClick)
  document.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <div
    ref="rootEl"
    class="kit-select"
    :class="{ 'kit-select--open': isOpen, 'kit-select--disabled': disabled }"
  >
    <button
      type="button"
      class="kit-select__trigger"
      :disabled="disabled"
      :aria-expanded="isOpen"
      aria-haspopup="listbox"
      @click="toggleOpen"
    >
      <span
        class="kit-select__value"
        :class="{ 'kit-select__value--placeholder': !hasSelection }"
      >
        {{ selectedLabel || placeholder }}
      </span>
      <Icon
        icon="mdi:chevron-down"
        class="kit-select__chevron"
        :class="{ 'kit-select__chevron--open': isOpen }"
      />
    </button>

    <div
      v-if="isOpen"
      class="kit-select__menu"
      role="listbox"
    >
      <button
        v-for="option in options"
        :key="String(option.value)"
        type="button"
        role="option"
        class="kit-select__option"
        :class="{ 'kit-select__option--active': String(option.value) === String(modelValue ?? '') }"
        :aria-selected="String(option.value) === String(modelValue ?? '')"
        @click="selectOption(option)"
      >
        <span class="kit-select__option-label">{{ option.label }}</span>
        <Icon
          v-if="String(option.value) === String(modelValue ?? '')"
          icon="mdi:check"
          class="kit-select__check"
        />
      </button>
    </div>
  </div>
</template>

<style scoped>
.kit-select {
  position: relative;
  width: 100%;
}

.kit-select__trigger {
  width: 100%;
  min-height: 40px;
  padding: 0 10px 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 6px;
  background-color: var(--bg-primary-color, #f3efe9);
  color: var(--fg-primary-color, #4a443c);
  font-family: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.kit-select__trigger:focus-visible,
.kit-select--open .kit-select__trigger {
  outline: none;
  border-color: var(--border-focus-color, #4b8266);
  box-shadow: 0 0 0 2px var(--bg-accent-overlay-color, rgba(75, 130, 102, 0.2));
}

.kit-select__trigger:disabled {
  background-color: var(--bg-disabled-color, #e8e2d9);
  color: var(--fg-disabled-color, #8e867b);
  cursor: not-allowed;
}

.kit-select__value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.4;
}

.kit-select__value--placeholder {
  color: var(--fg-tertiary-color, #a79c8e);
}

.kit-select__chevron {
  font-size: 18px;
  color: var(--fg-secondary-color, #8e867b);
  flex-shrink: 0;
  transition: transform 0.15s ease;
}

.kit-select__chevron--open {
  transform: rotate(180deg);
}

.kit-select__menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 40;
  max-height: 280px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--border-primary-color, #c7c0b6);
  border-radius: 8px;
  background-color: var(--bg-primary-color, #f3efe9);
  box-shadow:
    0 8px 24px rgba(74, 68, 60, 0.14),
    0 2px 6px rgba(74, 68, 60, 0.08);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.kit-select__option {
  width: 100%;
  min-height: 34px;
  padding: 6px 10px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--fg-primary-color, #4a443c);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  transition: background-color 0.12s ease;
}

.kit-select__option:hover {
  background-color: var(--bg-secondary-color, #e8e2d9);
}

.kit-select__option--active {
  background-color: var(--bg-accent-color, #e3eae6);
  color: var(--fg-accent-color, #4b8266);
  font-weight: 600;
}

.kit-select__option-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kit-select__check {
  font-size: 16px;
  flex-shrink: 0;
}
</style>
