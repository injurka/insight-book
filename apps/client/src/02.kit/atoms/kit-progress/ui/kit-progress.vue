<script setup lang="ts">
import { computed } from 'vue'

interface Props {
  value: number
  label: string
}

const props = defineProps<Props>()
const percent = computed(() => Math.min(100, Math.max(0, props.value || 0)))
</script>

<template>
  <span
    class="kit-progress"
    role="progressbar"
    :aria-label="label"
    :aria-valuenow="percent"
  >
    <span :style="{ width: `${percent}%` }" />
  </span>
</template>

<style scoped>
.kit-progress {
  display: block;
  width: 100%;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--fg-accent-color) 16%, var(--bg-primary-color));
}
.kit-progress > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--fg-accent-color);
}
@media (prefers-reduced-motion: no-preference) {
  .kit-progress > span {
    transition: width 180ms ease;
  }
}
</style>
