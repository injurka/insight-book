<script setup lang="ts">
export interface Props {
  ariaLabel?: string
  busy?: boolean
  flush?: boolean
}

withDefaults(defineProps<Props>(), {
  ariaLabel: undefined,
  busy: false,
  flush: false,
})
</script>

<template>
  <div
    class="table-wrap"
    :class="{ flush }"
    role="region"
    :aria-label="ariaLabel"
    :aria-busy="busy || undefined"
    tabindex="0"
  >
    <table class="table">
      <slot />
    </table>
  </div>
</template>

<style scoped>
.table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 10px;
  background-color: var(--bg-primary-color, #f3efe9);
}

.flush {
  border: none;
  border-radius: 0;
  background-color: transparent;
}

.table-wrap:focus-visible {
  outline: 2px solid var(--border-focus-color, #4b8266);
  outline-offset: 2px;
}

.table {
  width: 100%;
  border-collapse: collapse;
}

.table :deep(th) {
  text-align: left;
  padding: 10px 14px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--fg-secondary-color, #8e867b);
  text-transform: uppercase;
  letter-spacing: 0.45px;
  background-color: var(--bg-secondary-color, #e8e2d9);
  border-bottom: 1px solid var(--border-primary-color, #c7c0b6);
  white-space: nowrap;
}

.flush .table :deep(th) {
  background-color: transparent;
  padding: 9px 10px;
}

.table :deep(td) {
  padding: 11px 14px;
  font-size: 13.5px;
  color: var(--fg-primary-color, #4a443c);
  border-bottom: 1px solid var(--border-secondary-color, #d9d1c7);
  vertical-align: middle;
}

.flush .table :deep(td) {
  padding: 10px;
}

.table :deep(tbody tr:last-child > td) {
  border-bottom: none;
}

.table :deep(tbody tr:hover > td) {
  background-color: var(--bg-overlay-primary-color, rgba(142, 134, 123, 0.1));
}
</style>
