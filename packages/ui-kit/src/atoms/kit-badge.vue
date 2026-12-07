<script setup lang="ts">
export interface Props {
  variant?:
    | 'default'
    | 'neutral'
    | 'accent'
    | 'success'
    | 'danger'
    | 'warning'
    | 'info'
    | 'mono'
    | 'admin'
    | 'user'
    | 'pending'
    | 'approved'
    | 'rejected'
    | 'free'
    | 'pro'
    | 'active'
    | 'cooling'
    | 'inactive'
    | 'never_activated'
  size?: 'sm' | 'md'
  pill?: boolean
}

withDefaults(defineProps<Props>(), {
  variant: 'default',
  size: 'md',
  pill: false,
})
</script>

<template>
  <span
    class="badge"
    :class="[
      variant,
      size,
      { pill },
    ]"
  >
    <slot />
  </span>
</template>

<style scoped>
.badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-weight: 600;
  line-height: 1.4;
  border-radius: 5px;
  letter-spacing: 0.2px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.sm {
  font-size: 11px;
  padding: 1px 7px;
}

.md {
  font-size: 12px;
  padding: 2px 9px;
}

.pill {
  border-radius: 999px;
}

.badge :deep(svg) {
  font-size: 1.1em;
  flex-shrink: 0;
}

.default,
.neutral,
.free {
  background-color: var(--bg-tertiary-color, #d9d1c7);
  color: var(--fg-primary-color, #4a443c);
}

.mono {
  font-family: monospace;
  background-color: var(--bg-tertiary-color, #d9d1c7);
  color: var(--fg-primary-color, #4a443c);
}

.accent {
  background-color: var(--bg-accent-color, #e3eae6);
  color: var(--fg-accent-color, #4b8266);
}

.user {
  background-color: var(--bg-tertiary-color, #d9d1c7);
  color: var(--fg-primary-color, #4a443c);
  border: 1px solid var(--border-primary-color, #c7c0b6);
}

.admin,
.pro {
  background-color: var(--fg-accent-color, #4b8266);
  color: var(--fg-inverted-color, #f3efe9);
}

.pending,
.warning {
  background-color: var(--bg-warning-color, #fcf4dd);
  color: var(--fg-warning-color, #b38f2b);
}

.approved,
.success {
  background-color: var(--bg-success-color, #e4eee6);
  color: var(--fg-success-color, #4b8266);
}

.rejected,
.danger {
  background-color: var(--bg-error-color, #f5e3e3);
  color: var(--fg-error-color, #c46d6d);
}

.info {
  background-color: var(--bg-info-color, #e0e7ee);
  color: var(--fg-info-color, #617a94);
}

.active {
  background-color: var(--bg-success-color, #e4eee6);
  color: #2d5641;
  border: 1px solid var(--border-success-color, #7dae94);
}

.cooling {
  background-color: var(--bg-warning-color, #fcf4dd);
  color: #7a5e0b;
  border: 1px solid var(--border-warning-color, #dac288);
}

.inactive {
  background-color: var(--bg-error-color, #f5e3e3);
  color: #8f3535;
  border: 1px solid var(--border-error-color, #d49898);
}

.never_activated {
  background-color: var(--bg-info-color, #e0e7ee);
  color: #3f556b;
  border: 1px solid var(--border-info-color, #95a9bd);
}
</style>
