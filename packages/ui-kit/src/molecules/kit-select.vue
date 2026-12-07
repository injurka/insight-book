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
  size?: 'sm' | 'md'
  ariaLabel?: string
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  placeholder: '',
  disabled: false,
  size: 'md',
  ariaLabel: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const rootEl = useTemplateRef<HTMLDivElement>('rootEl')
const triggerEl = useTemplateRef<HTMLButtonElement>('triggerEl')
const isOpen = ref(false)
const activeIndex = ref(-1)

const selectedIndex = computed(() => {
  const current = String(props.modelValue ?? '')

  return props.options.findIndex(opt => String(opt.value) === current)
})

const selectedLabel = computed(() => {
  const matched = selectedIndex.value >= 0 ? props.options[selectedIndex.value] : undefined

  return matched ? matched.label : props.placeholder
})

const hasSelection = computed(() => selectedIndex.value >= 0)

function open() {
  if (props.disabled)
    return

  isOpen.value = true
  activeIndex.value = selectedIndex.value >= 0 ? selectedIndex.value : 0
}

function toggleOpen() {
  if (isOpen.value)
    close()
  else
    open()
}

function close() {
  isOpen.value = false
  activeIndex.value = -1
}

function selectOption(option: SelectOption) {
  emit('update:modelValue', String(option.value))
  close()
  triggerEl.value?.focus()
}

function moveActive(delta: number) {
  if (!isOpen.value) {
    open()

    return
  }

  activeIndex.value = (activeIndex.value + delta + props.options.length) % props.options.length
}

function selectActive(event: KeyboardEvent) {
  const option = props.options[activeIndex.value]

  if (!isOpen.value || !option)
    return

  event.preventDefault()
  selectOption(option)
}

function handleTriggerKeydown(event: KeyboardEvent) {
  if (props.disabled)
    return

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    moveActive(event.key === 'ArrowDown' ? 1 : -1)

    return
  }

  if (event.key === 'Enter' || event.key === ' ') {
    selectActive(event)

    return
  }

  if (event.key === 'Escape' && isOpen.value) {
    event.preventDefault()
    close()
  }
}

function handleDocumentClick(event: MouseEvent) {
  if (!isOpen.value)
    return

  const target = event.target as Node | null

  if (rootEl.value && target && !rootEl.value.contains(target))
    close()
}

function handleDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isOpen.value)
    close()
}

onMounted(() => {
  document.addEventListener('click', handleDocumentClick)
  document.addEventListener('keydown', handleDocumentKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleDocumentClick)
  document.removeEventListener('keydown', handleDocumentKeydown)
})
</script>

<template>
  <div
    ref="rootEl"
    class="select"
    :class="[size, { 'is-open': isOpen, 'is-disabled': disabled }]"
  >
    <button
      ref="triggerEl"
      type="button"
      class="trigger"
      :disabled="disabled"
      :aria-expanded="isOpen"
      :aria-label="ariaLabel"
      aria-haspopup="listbox"
      @click="toggleOpen"
      @keydown="handleTriggerKeydown"
    >
      <span class="value" :class="{ placeholder: !hasSelection }">
        {{ selectedLabel || placeholder }}
      </span>
      <Icon
        icon="mdi:chevron-down"
        class="chevron"
        :class="{ rotated: isOpen }"
      />
    </button>

    <Transition name="fade">
      <div
        v-if="isOpen"
        class="menu"
        role="listbox"
      >
        <button
          v-for="(option, index) in options"
          :key="String(option.value)"
          type="button"
          role="option"
          class="option"
          :class="{
            active: String(option.value) === String(modelValue ?? ''),
            focused: index === activeIndex,
          }"
          :aria-selected="String(option.value) === String(modelValue ?? '')"
          @mouseenter="activeIndex = index"
          @click="selectOption(option)"
        >
          <span class="option-label">{{ option.label }}</span>
          <Icon
            v-if="String(option.value) === String(modelValue ?? '')"
            icon="mdi:check"
            class="check"
          />
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.select {
  position: relative;
  width: 100%;
  min-width: 0;
}

.trigger {
  width: 100%;
  min-height: 38px;
  padding: 0 10px 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 7px;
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

.sm .trigger {
  min-height: 32px;
  padding: 0 8px 0 10px;
  font-size: 13px;
  border-radius: 6px;
}

.trigger:focus-visible,
.is-open .trigger {
  outline: none;
  border-color: var(--border-focus-color, #4b8266);
  box-shadow: 0 0 0 2px var(--bg-accent-overlay-color, rgba(75, 130, 102, 0.2));
}

.trigger:disabled {
  background-color: var(--bg-disabled-color, #e8e2d9);
  color: var(--fg-disabled-color, #8e867b);
  cursor: not-allowed;
}

.value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.4;
}

.placeholder {
  color: var(--fg-tertiary-color, #a79c8e);
}

.chevron {
  font-size: 18px;
  color: var(--fg-secondary-color, #8e867b);
  flex-shrink: 0;
  transition: transform 0.15s ease;
}

.rotated {
  transform: rotate(180deg);
}

.menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  min-width: 100%;
  z-index: 50;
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

.option {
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

.sm .option {
  min-height: 30px;
  font-size: 13px;
}

.option:hover,
.focused {
  background-color: var(--bg-secondary-color, #e8e2d9);
}

.active {
  background-color: var(--bg-accent-color, #e3eae6);
  color: var(--fg-accent-color, #4b8266);
  font-weight: 600;
}

.option-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.check {
  font-size: 16px;
  flex-shrink: 0;
}

.fade-enter-active,
.fade-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.12s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
