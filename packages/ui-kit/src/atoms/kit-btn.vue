<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed } from 'vue'

export interface Props {
  variant?:
    | 'primary'
    | 'success'
    | 'danger'
    | 'secondary'
    | 'ghost'
    | 'ghost-danger'
    | 'ghost-success'
    | 'subtle'
    | 'subtle-danger'
    | 'outline'
  size?: 'sm' | 'md' | 'lg'
  icon?: boolean
  block?: boolean
  loading?: boolean
  disabled?: boolean
  type?: 'button' | 'submit' | 'reset'
  href?: string
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'primary',
  size: 'md',
  icon: false,
  block: false,
  loading: false,
  disabled: false,
  type: 'button',
  href: undefined,
})

const isDisabled = computed(() => props.disabled || props.loading)
</script>

<template>
  <a
    v-if="href"
    class="kit-btn"
    :class="[
      variant,
      size,
      {
        'icon-only': icon,
        'block': block,
        'is-disabled': isDisabled,
      },
    ]"
    :href="isDisabled ? undefined : href"
    :aria-disabled="isDisabled || undefined"
    v-bind="$attrs"
  >
    <span class="inner">
      <Icon v-if="loading" icon="mdi:loading" class="spinner" />
      <slot v-if="!icon || !loading" />
    </span>
  </a>

  <button
    v-else
    class="kit-btn"
    :class="[
      variant,
      size,
      {
        'icon-only': icon,
        'block': block,
      },
    ]"
    :disabled="isDisabled"
    :aria-busy="loading || undefined"
    :type="type"
    v-bind="$attrs"
  >
    <span class="inner">
      <Icon v-if="loading" icon="mdi:loading" class="spinner" />
      <slot v-if="!icon || !loading" />
    </span>
  </button>
</template>

<style scoped>
.kit-btn {
  appearance: none;
  border: 1px solid transparent;
  border-radius: 7px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: inherit;
  font-weight: 500;
  letter-spacing: normal;
  line-height: 1.2;
  min-width: 0;
  text-decoration: none;
  text-transform: none;
  white-space: nowrap;
  flex-shrink: 0;
  transition:
    background-color 0.15s ease-in-out,
    border-color 0.15s ease-in-out,
    color 0.15s ease-in-out,
    opacity 0.15s ease-in-out;
  user-select: none;
}

.sm {
  min-height: 30px;
  padding: 5px 10px;
  font-size: 13px;
  border-radius: 6px;
}

.md {
  min-height: 36px;
  padding: 7px 14px;
  font-size: 14px;
}

.lg {
  min-height: 44px;
  padding: 10px 18px;
  font-size: 14.5px;
  font-weight: 600;
}

.icon-only.sm {
  width: 30px;
  height: 30px;
  padding: 0;
  font-size: 16px;
}

.icon-only.md {
  width: 36px;
  height: 36px;
  padding: 0;
  font-size: 18px;
}

.icon-only.lg {
  width: 42px;
  height: 42px;
  padding: 0;
  font-size: 20px;
}

.block {
  width: 100%;
}

.kit-btn:focus-visible {
  outline: 2px solid var(--border-focus-color, #4b8266);
  outline-offset: 2px;
}

.kit-btn:disabled,
.is-disabled {
  cursor: not-allowed;
  opacity: 0.55;
  pointer-events: none;
}

.inner {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  line-height: 1.2;
}

.inner :deep(svg) {
  display: inline-block;
  vertical-align: middle;
  flex-shrink: 0;
  font-size: 1.15em;
}

.spinner {
  animation: kit-btn-spin 0.8s linear infinite;
}

@keyframes kit-btn-spin {
  to {
    transform: rotate(360deg);
  }
}

.primary {
  background-color: var(--fg-accent-color, #4b8266);
  color: #ffffff;
}

.primary:hover:not(:disabled):not(.is-disabled) {
  background-color: var(--bg-action-hover-color, #5a9c7b);
}

.secondary {
  background-color: var(--bg-tertiary-color, #d9d1c7);
  color: var(--fg-primary-color, #4a443c);
}

.secondary:hover:not(:disabled):not(.is-disabled) {
  background-color: var(--border-primary-color, #c7c0b6);
}

.success {
  background-color: var(--fg-success-color, #4b8266);
  color: #ffffff;
}

.success:hover:not(:disabled):not(.is-disabled) {
  background-color: var(--bg-action-hover-color, #5a9c7b);
}

.danger {
  background-color: var(--fg-error-color, #c46d6d);
  color: #ffffff;
}

.danger:hover:not(:disabled):not(.is-disabled) {
  opacity: 0.9;
}

.ghost {
  background-color: transparent;
  color: var(--fg-secondary-color, #8e867b);
}

.ghost:hover:not(:disabled):not(.is-disabled) {
  background-color: var(--bg-hover-color, #d9d1c7);
  color: var(--fg-primary-color, #4a443c);
}

.ghost-danger,
.subtle-danger {
  background-color: transparent;
  color: var(--fg-secondary-color, #8e867b);
}

.ghost-danger:hover:not(:disabled):not(.is-disabled),
.subtle-danger:hover:not(:disabled):not(.is-disabled) {
  background-color: rgba(196, 109, 109, 0.15);
  color: var(--fg-error-color, #c46d6d);
}

.ghost-success {
  background-color: transparent;
  color: var(--fg-secondary-color, #8e867b);
}

.ghost-success:hover:not(:disabled):not(.is-disabled) {
  background-color: rgba(75, 130, 102, 0.15);
  color: var(--fg-success-color, #4b8266);
}

.subtle {
  background-color: var(--bg-secondary-color, #e8e2d9);
  border-color: var(--border-secondary-color, #d9d1c7);
  color: var(--fg-primary-color, #4a443c);
}

.subtle:hover:not(:disabled):not(.is-disabled) {
  background-color: var(--bg-tertiary-color, #d9d1c7);
  border-color: var(--border-primary-color, #c7c0b6);
}

.outline {
  background-color: var(--bg-primary-color, #f3efe9);
  border-color: var(--border-primary-color, #c7c0b6);
  color: var(--fg-primary-color, #4a443c);
}

.outline:hover:not(:disabled):not(.is-disabled) {
  background-color: var(--bg-secondary-color, #e8e2d9);
  border-color: var(--fg-secondary-color, #8e867b);
}
</style>
