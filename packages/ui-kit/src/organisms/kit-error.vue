<script setup lang="ts">
import { Icon } from '@iconify/vue'

export interface Props {
  message?: string
}

defineProps<Props>()
</script>

<template>
  <div class="kit-error" role="alert">
    <Icon icon="mdi:alert-circle-outline" class="kit-error__icon" />
    <span class="kit-error__text">{{ message || 'Произошла ошибка' }}</span>
  </div>
</template>

<style scoped>
.kit-error {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  margin-bottom: 12px;
  padding: 10px 14px;
  border-radius: 6px;
  border: 1px solid var(--border-error-color, #d49898);
  background-color: var(--bg-error-color, #f5e3e3);
  color: var(--fg-error-color, #c46d6d);
  font-size: 14px;
  line-height: 1.4;
}

.kit-error__icon {
  font-size: 18px;
  flex-shrink: 0;
}

.kit-error__text {
  min-width: 0;
  word-break: break-word;
}
</style>
