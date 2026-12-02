<script setup lang="ts">
export interface Props {
  variant?:
    | 'default'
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
}

withDefaults(defineProps<Props>(), {
  variant: 'default',
})
</script>

<template>
  <span class="kit-badge" :class="`kit-badge--${variant}`">
    <slot />
  </span>
</template>

<style scoped>
.kit-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  padding: 2px 10px;
  border-radius: 4px;
  letter-spacing: 0.2px;
  white-space: nowrap;
}

.kit-badge--default {
  background-color: #dfd7cc;
  color: #3d3730;
}

.kit-badge--user {
  background-color: #dfd7cc;
  color: #3d3730;
  border: 1px solid #c7c0b6;
}

.kit-badge--admin {
  background-color: #4b8266;
  color: #f3efe9;
}

.kit-badge--free {
  background-color: #dcd5c9;
  color: #3d3730;
}

.kit-badge--pro {
  background-color: #4b8266;
  color: #ffffff;
}

.kit-badge--pending {
  background-color: #fcf4dd;
  color: #7a5e0b;
}

.kit-badge--approved {
  background-color: #e4eee6;
  color: #2d5641;
}

.kit-badge--rejected {
  background-color: #f5e3e3;
  color: #8f3535;
}

.kit-badge--active {
  background-color: var(--bg-success-color, #e4eee6);
  color: #2d5641;
  border: 1px solid var(--border-success-color, #7dae94);
}

.kit-badge--cooling {
  background-color: var(--bg-warning-color, #fcf4dd);
  color: #7a5e0b;
  border: 1px solid var(--border-warning-color, #dac288);
}

.kit-badge--inactive {
  background-color: var(--bg-error-color, #f5e3e3);
  color: #8f3535;
  border: 1px solid var(--border-error-color, #d49898);
}

.kit-badge--never_activated {
  background-color: var(--bg-info-color, #e0e7ee);
  color: #3f556b;
  border: 1px solid var(--border-info-color, #95a9bd);
}
</style>
