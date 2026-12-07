<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed } from 'vue'

export interface Props {
  variant?: 'error' | 'success' | 'warning' | 'info'
  message?: string
  closable?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'info',
  message: '',
  closable: false,
})

const emit = defineEmits<{
  close: []
}>()

const iconMap: Record<NonNullable<Props['variant']>, string> = {
  error: 'mdi:alert-circle-outline',
  success: 'mdi:check-circle-outline',
  warning: 'mdi:alert-outline',
  info: 'mdi:information-outline',
}

const resolvedIcon = computed(() => iconMap[props.variant])
const role = computed(() => (props.variant === 'error' || props.variant === 'warning' ? 'alert' : 'status'))
</script>

<template>
  <div class="alert" :class="variant" :role="role">
    <Icon :icon="resolvedIcon" class="icon" />
    <div class="content">
      <slot>{{ message }}</slot>
    </div>
    <button
      v-if="closable"
      type="button"
      class="close-btn"
      aria-label="Закрыть"
      @click="emit('close')"
    >
      <Icon icon="mdi:close" />
    </button>
  </div>
</template>

<style scoped>
.alert {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 13.5px;
  line-height: 1.4;
}

.error {
  border-color: var(--border-error-color, #d49898);
  background-color: var(--bg-error-color, #f5e3e3);
  color: var(--fg-error-color, #c46d6d);
}

.success {
  border-color: var(--border-success-color, #7dae94);
  background-color: var(--bg-success-color, #e4eee6);
  color: var(--fg-success-color, #4b8266);
}

.warning {
  border-color: var(--border-warning-color, #dac288);
  background-color: var(--bg-warning-color, #fcf4dd);
  color: var(--fg-warning-color, #b38f2b);
}

.info {
  border-color: var(--border-info-color, #95a9bd);
  background-color: var(--bg-info-color, #e0e7ee);
  color: var(--fg-info-color, #617a94);
}

.icon {
  font-size: 18px;
  flex-shrink: 0;
}

.content {
  flex: 1 1 auto;
  min-width: 0;
  word-break: break-word;
}

.close-btn {
  border: none;
  background: transparent;
  color: currentColor;
  opacity: 0.7;
  cursor: pointer;
  width: 24px;
  height: 24px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.close-btn:hover {
  opacity: 1;
  background: rgba(0, 0, 0, 0.06);
}
</style>
