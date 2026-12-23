<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRepos } from '~/00.plugins/di'
import { KitSelect } from '~/02.kit'

const { t, locale } = useI18n()
const { chatgpt } = useRepos().analysis
const period = ref('1')
const group = ref('model')
const periods = computed(() => ['1', '7', '30'].map(value => ({ value, label: t(`chatgpt.periods.d${value}`) })))
const groups = computed(() => ['model', 'feature'].map(value => ({ value, label: t(`chatgpt.by.${value}`) })))
const summary = computed(() => chatgpt.usage(Number(period.value), group.value === 'model' ? 'model' : 'feature'))
const rows = computed(() => [
  { ...summary.value.total, label: t('chatgpt.total') },
  ...summary.value.rows.map(row => ({ ...row, label: group.value === 'model' ? row.name : t(`chatgpt.features.${row.name}`) })),
])
function number(value: number) {
  return value.toLocaleString(locale.value, { maximumFractionDigits: 2 })
}
</script>

<template>
  <section class="usage">
    <h4>{{ t('chatgpt.stats') }}</h4>
    <div class="filters">
      <KitSelect v-model="period" :options="periods" :aria-label="t('chatgpt.period')" />
      <KitSelect v-model="group" :options="groups" :aria-label="t('chatgpt.group')" />
    </div>
    <template v-if="summary.total.calls">
      <div v-for="row in rows" :key="row.label" class="entry">
        <strong>{{ row.label }}</strong>
        <span>{{ t('chatgpt.tokens', { count: number(row.input + row.output) }) }}</span>
        <small>{{ t('chatgpt.split', { input: number(row.input), output: number(row.output) }) }}</small>
        <small>{{ t('chatgpt.requests', { calls: number(row.calls), seconds: number(row.ms / row.calls / 1000) }) }}</small>
      </div>
      <small v-if="summary.total.missing">{{ t('chatgpt.missing') }}</small>
    </template>
    <small v-else>{{ t('chatgpt.empty') }}</small>
    <small>{{ t('chatgpt.local') }}</small>
  </section>
</template>

<style scoped lang="scss">
.usage {
  display: grid;
  gap: 12px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
  h4 {
    margin: 0;
  }
  small {
    line-height: 1.5;
    opacity: 0.8;
  }
}
.filters {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr));
  gap: 8px;
}
.entry {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: 4px 12px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  overflow-wrap: anywhere;
  small {
    width: 100%;
  }
}
</style>
