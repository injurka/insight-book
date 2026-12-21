<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { useI18n } from 'vue-i18n'

interface Props { value?: string | number, label: string }
defineProps<Props>()
const selected = defineModel<boolean>()
const { t } = useI18n()
</script>

<template>
  <button
    type="button"
    class="suggestion"
    :aria-label="`${t('library.aiSuggestion')} · ${label} · ${value}`"
    :aria-pressed="!!selected"
    @click="selected = !selected"
  >
    <Icon :icon="selected ? 'mdi:check-circle' : 'mdi:circle-outline'" />
    <span>{{ value }}</span>
  </button>
</template>

<style scoped>
.suggestion {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  padding: 6px 10px;
  border: 1px solid var(--border-primary-color);
  border-radius: 8px;
  background: transparent;
  color: var(--fg-secondary-color);
  font: inherit;
  font-size: 0.84rem;
  text-align: start;
  line-height: 1.4;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.suggestion[aria-pressed='true'] {
  background: color-mix(in srgb, var(--fg-accent-color) 9%, transparent);
  border-color: color-mix(in srgb, var(--fg-accent-color) 35%, transparent);
  color: var(--fg-primary-color);
}
.suggestion svg {
  flex: none;
  font-size: 16px;
}
.suggestion[aria-pressed='true'] svg {
  color: var(--fg-accent-color);
}
.suggestion:hover,
.suggestion:focus-visible {
  border-color: var(--fg-accent-color);
}
</style>
