<script setup lang="ts">
import { Icon } from '@iconify/vue'

export interface Props {
  icon: string
  loading?: boolean
}

withDefaults(defineProps<Props>(), {
  loading: false,
})
</script>

<template>
  <Icon
    :icon="loading ? 'mdi:loading' : icon"
    :class="{ 'is-spinning': loading }"
    aria-hidden="true"
  />
</template>

<style scoped lang="scss">
@media (prefers-reduced-motion: no-preference) {
  .is-spinning {
    animation: analyzer-spin 0.9s linear infinite;
  }
}

@keyframes analyzer-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
