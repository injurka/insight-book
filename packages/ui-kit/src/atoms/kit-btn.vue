<script setup lang="ts">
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
  disabled?: boolean
  type?: 'button' | 'submit' | 'reset'
}

withDefaults(defineProps<Props>(), {
  variant: 'primary',
  disabled: false,
  type: 'button',
})
</script>

<template>
  <button
    class="kit-btn"
    :class="`kit-btn--${variant}`"
    :disabled="disabled"
    :type="type"
    v-bind="$attrs"
  >
    <span class="kit-btn__inner">
      <slot />
    </span>
  </button>
</template>

<style scoped>
.kit-btn {
  appearance: none;
  border: 1px solid transparent;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  letter-spacing: normal;
  line-height: 1.2;
  min-width: 0;
  min-height: 32px;
  padding: 6px 14px;
  text-transform: none;
  transition:
    background-color 0.15s ease-in-out,
    border-color 0.15s ease-in-out,
    color 0.15s ease-in-out,
    opacity 0.15s ease-in-out;
  user-select: none;
}

.kit-btn:focus-visible {
  outline: 2px solid var(--border-focus-color, #4b8266);
  outline-offset: 2px;
}

.kit-btn:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.kit-btn__inner {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  line-height: 1.2;
}

.kit-btn__inner :deep(svg) {
  display: inline-block;
  vertical-align: middle;
  flex-shrink: 0;
  font-size: 1.1em;
}

.kit-btn--primary {
  background-color: var(--bg-action-hover-color, #5a9c7b);
  color: #ffffff;
}

.kit-btn--secondary {
  background-color: var(--bg-overlay-secondary-color, #d9d1c7);
  color: var(--fg-primary-color, #4a443c);
}

.kit-btn--success {
  background-color: var(--fg-success-color, #4b8266);
  color: #ffffff;
}

.kit-btn--danger {
  background-color: var(--fg-error-color, #c46d6d);
  color: #ffffff;
}

.kit-btn--ghost {
  background-color: transparent;
  color: var(--fg-secondary-color, #8e867b);
}

.kit-btn--ghost:hover:not(:disabled) {
  background-color: var(--bg-hover-color, #d9d1c7);
  color: var(--fg-primary-color, #4a443c);
}

.kit-btn--ghost-danger,
.kit-btn--subtle-danger {
  background-color: transparent;
  color: var(--fg-secondary-color, #8e867b);
}

.kit-btn--ghost-danger:hover:not(:disabled),
.kit-btn--subtle-danger:hover:not(:disabled) {
  background-color: rgba(196, 109, 109, 0.15);
  color: var(--fg-error-color, #c46d6d);
}

.kit-btn--ghost-success {
  background-color: transparent;
  color: var(--fg-secondary-color, #8e867b);
}

.kit-btn--ghost-success:hover:not(:disabled) {
  background-color: rgba(75, 130, 102, 0.15);
  color: var(--fg-success-color, #4b8266);
}

.kit-btn--subtle {
  background-color: var(--bg-overlay-primary-color, rgba(142, 134, 123, 0.12));
  color: var(--fg-primary-color, #4a443c);
}

.kit-btn--subtle:hover:not(:disabled) {
  background-color: var(--bg-hover-color, #d9d1c7);
}

.kit-btn--outline {
  background-color: transparent;
  border-color: var(--border-primary-color, #c7c0b6);
  color: var(--fg-primary-color, #4a443c);
}

.kit-btn--outline:hover:not(:disabled) {
  background-color: var(--bg-hover-color, rgba(142, 134, 123, 0.1));
}

.kit-btn:hover:not(:disabled) {
  opacity: 0.94;
}
</style>
