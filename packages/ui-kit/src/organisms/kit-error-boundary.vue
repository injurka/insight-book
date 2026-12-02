<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { onErrorCaptured, ref, watch } from 'vue'

export interface Props {
  label?: string
  fallbackMessage?: string
  retryLabel?: string
  compact?: boolean
  resetKey?: string | number | boolean
}

const props = withDefaults(defineProps<Props>(), {
  label: undefined,
  fallbackMessage: 'Component failed to render',
  retryLabel: 'Retry',
  compact: false,
  resetKey: undefined,
})

const emit = defineEmits<{
  error: [error: unknown, info: string]
}>()

const capturedError = ref<Error | null>(null)
const retryCounter = ref(0)

watch(() => props.resetKey, () => {
  if (capturedError.value)
    reset()
})

function reset() {
  capturedError.value = null
  retryCounter.value += 1
}

onErrorCaptured((err, _instance, info) => {
  const normalized = err instanceof Error ? err : new Error(String(err))
  capturedError.value = normalized
  console.error(`[ErrorBoundary${props.label ? `:${props.label}` : ''}]`, normalized, info)
  emit('error', err, info)

  return false
})
</script>

<template>
  <slot
    v-if="capturedError"
    name="fallback"
    :error="capturedError"
    :reset="reset"
  >
    <div
      class="kit-error-boundary"
      :class="{ 'kit-error-boundary--compact': compact }"
      role="alert"
    >
      <Icon icon="mdi:alert-outline" class="kit-error-boundary__icon" />
      <span class="kit-error-boundary__text">
        <strong v-if="label">{{ label }}: </strong>{{ fallbackMessage }}
      </span>
      <button
        type="button"
        class="kit-error-boundary__retry"
        @click="reset"
      >
        {{ retryLabel }}
      </button>
    </div>
  </slot>
  <div v-else :key="retryCounter" class="kit-error-boundary__content">
    <slot />
  </div>
</template>

<style scoped>
.kit-error-boundary__content {
  display: contents;
}

.kit-error-boundary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-error-color, #e87899);
  background-color: var(--bg-error-color, #f3d9e0);
  color: var(--fg-error-color, #e14775);
  font-size: 13px;
  line-height: 1.4;
}

.kit-error-boundary--compact {
  padding: 4px 8px;
  font-size: 12px;
  border-radius: 6px;
}

.kit-error-boundary__icon {
  font-size: 16px;
  flex-shrink: 0;
}

.kit-error-boundary__text {
  min-width: 0;
}

.kit-error-boundary__retry {
  appearance: none;
  border: 1px solid var(--border-error-color, #e87899);
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  padding: 2px 8px;
  transition: opacity 0.15s ease;
}

.kit-error-boundary__retry:hover {
  opacity: 0.8;
}
</style>
