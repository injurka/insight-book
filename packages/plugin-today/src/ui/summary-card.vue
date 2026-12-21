<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { KitProgress } from '~/02.kit'
import { formatCount, useText } from '../locales'
import { usePlan } from '../model/use-plan'

const {
  api,
  day,
  minutes,
  plan,
  percent,
  loading,
  failed,
  active,
} = usePlan()
const t = useText()
const { locale } = useI18n()
const tasks = computed(() => plan.value.filter(row => !row.skipped))
const complete = computed(() => !loading.value && !failed.value && tasks.value.length > 0 && tasks.value.every(row => row.completed >= row.total))
const started = computed(() => active.value || tasks.value.some(row => row.completed))
const inProgress = computed(() => !loading.value && !complete.value && !day.value?.ended && started.value)
const action = computed(() => {
  if (complete.value || day.value?.ended || !tasks.value.length)
    return t('openPlan')

  return inProgress.value ? t('resume') : t('start')
})
const details = computed(() => {
  if (loading.value)
    return t('loading')

  if (complete.value)
    return t('planComplete')

  if (day.value?.ended)
    return t('finished')

  if (!tasks.value.length)
    return t(failed.value ? 'error' : 'empty')

  return tasks.value.filter(row => row.completed < row.total).slice(0, 3).map((row) => {
    const count = row.total - row.completed

    if (row.provider === 'core') {
      if (row.id === 'new' || row.id === 'review' || row.id === 'quote')
        return formatCount(locale.value, row.id, count)

      if (row.category === 'reading')
        return formatCount(locale.value, 'page', count)
    }

    return t(row.category)
  }).join(' · ')
})
</script>

<template>
  <button type="button" class="summary" @click="api.openPlugin()">
    <Icon class="symbol" :icon="complete ? 'mdi:check-circle-outline' : 'mdi:weather-sunny'" />
    <span class="body">
      <span class="heading">
        <strong>{{ t('todayPlan') }}</strong>
        <span class="duration"><Icon icon="mdi:clock-outline" /> {{ minutes }} {{ t('min') }}</span>
      </span>
      <span class="details">{{ details }}</span>
      <span v-if="inProgress" class="progress">
        <KitProgress class="track" :value="percent" :label="t('progress')" />
        {{ percent }}%
      </span>
    </span>
    <span class="action">{{ action }} <Icon icon="mdi:arrow-right" /></span>
  </button>
</template>

<style scoped>
.summary {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 1rem;
  margin-bottom: 1.5rem;
  padding: 1rem 1.25rem;
  border: 1px solid color-mix(in srgb, var(--fg-accent-color) 25%, transparent);
  border-radius: 14px;
  background: color-mix(in srgb, var(--fg-accent-color) 6%, var(--bg-secondary-color));
  color: var(--fg-primary-color);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.summary:hover,
.summary:focus-visible {
  border-color: var(--fg-accent-color);
}
.symbol {
  flex: none;
  color: var(--fg-accent-color);
  font-size: 1.65rem;
}
.body {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 0.35rem;
}
.heading,
.duration,
.action,
.progress {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
.heading {
  flex-wrap: wrap;
  column-gap: 0.9rem;
}
.duration,
.details,
.progress {
  color: var(--fg-secondary-color);
  font-size: 0.85rem;
}
.action {
  padding: 0.5rem 0.9rem;
  border-radius: 9px;
  background: var(--fg-accent-color);
  color: var(--bg-primary-color);
  font-size: 0.9rem;
  font-weight: 600;
}
.track {
  max-width: 20rem;
}
@media (max-width: 640px) {
  .summary {
    padding: 0.85rem;
    gap: 0.7rem;
    flex-wrap: wrap;
  }
  .symbol {
    display: none;
  }
  .body {
    flex-basis: 100%;
  }
  .action {
    justify-content: center;
    width: 100%;
  }
}
</style>
