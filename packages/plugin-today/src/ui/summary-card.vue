<script setup lang="ts">
import { useText } from '../locales'
import { useToday } from '../model/runtime'

const { api, day, settings, summary } = useToday()
const t = useText()
</script>

<template>
  <button type="button" class="summary" @click="api.openPlugin()">
    <strong>{{ t('name') }}</strong>
    <span v-if="day?.ended">✓ {{ t('finished') }}</span>
    <span v-else>{{ day?.minutes ?? settings.minutes }} {{ t('min') }} · {{ summary.completed ? t('resume') : t('plan') }}</span>
    <span v-if="summary.completed">{{ summary.completed }} ✓</span>
    <span>→</span>
  </button>
</template>

<style scoped>
.summary {
  width: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  cursor: pointer;
  padding: 13px 18px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 14px;
  background: var(--bg-secondary-color);
  color: var(--fg-primary-color);
  font: inherit;
  font-size: 0.88rem;
}
.summary strong,
.summary:hover {
  color: var(--fg-accent-color);
}
.summary span:last-child {
  margin-left: auto;
}
</style>
