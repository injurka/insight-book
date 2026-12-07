<script setup lang="ts">
import type { TabItem } from '@injurka/insight-book-ui-kit'
import type { AdminUserDetailedAnalytics, UserLlmPeriodBreakdown } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitBtn, KitEmpty, KitPanel, KitTabs } from '@injurka/insight-book-ui-kit'
import { computed, ref } from 'vue'
import { formatCost, formatTokens, getLlmActionLabel } from '~/03.domain/user'

interface Props {
  llm: AdminUserDetailedAnalytics['llm']
}
type PeriodKey = '7d' | '30d' | 'all'
type ViewMode = 'actions' | 'models'
interface DisplayRow {
  key: string
  label: string
  code: string
  tokens: number
  cost: number
}

const props = defineProps<Props>()

const COLLAPSED_LIMIT = 7

const period = ref<PeriodKey>('all')
const viewMode = ref<ViewMode>('actions')
const expanded = ref(false)

const periodTabs: TabItem<PeriodKey>[] = [
  { value: '7d', label: '7 дн.' },
  { value: '30d', label: '30 дн.' },
  { value: 'all', label: 'Всё время' },
]

const modeTabs: TabItem<ViewMode>[] = [
  { value: 'actions', label: 'По действиям' },
  { value: 'models', label: 'По моделям' },
]

const activeBreakdown = computed<UserLlmPeriodBreakdown>(() => {
  const fromPeriod = props.llm.periods?.[period.value]

  if (fromPeriod)
    return fromPeriod

  return {
    totalCost: props.llm.totalCost,
    totalInputTokens: props.llm.totalInputTokens,
    totalOutputTokens: props.llm.totalOutputTokens,
    byAction: props.llm.byAction,
    byModel: props.llm.byModel ?? [],
  }
})

const allRows = computed<DisplayRow[]>(() => {
  if (viewMode.value === 'models') {
    return activeBreakdown.value.byModel.map(item => ({
      key: item.model,
      label: item.model,
      code: '',
      tokens: item.inputTokens + item.outputTokens,
      cost: item.cost,
    }))
  }

  return activeBreakdown.value.byAction.map((item) => {
    const mapped = getLlmActionLabel(item.action)

    return {
      key: item.action,
      label: mapped ?? item.action,
      code: mapped ? item.action : '',
      tokens: item.inputTokens + item.outputTokens,
      cost: item.cost,
    }
  })
})

const hiddenCount = computed(() => Math.max(0, allRows.value.length - COLLAPSED_LIMIT))
const rows = computed(() => (expanded.value ? allRows.value : allRows.value.slice(0, COLLAPSED_LIMIT)))
const maxBarValue = computed(() => {
  if (viewMode.value === 'models')
    return Math.max(0.0001, ...allRows.value.map(r => r.cost))

  return Math.max(1, ...allRows.value.map(r => r.tokens))
})
const totalPeriodTokens = computed(() => activeBreakdown.value.totalInputTokens + activeBreakdown.value.totalOutputTokens)

function barWidth(row: DisplayRow): number {
  const value = viewMode.value === 'models' ? row.cost : row.tokens

  return Math.round((value / maxBarValue.value) * 100)
}
function costShare(cost: number): string {
  const total = activeBreakdown.value.totalCost

  if (total <= 0 || cost <= 0)
    return ''

  const pct = Math.round((cost / total) * 100)

  return pct > 0 ? `${pct}%` : '<1%'
}
</script>

<template>
  <KitPanel title="Использование AI" icon="mdi:sparkles">
    <template #meta>
      <span class="meta-tokens">{{ formatTokens(totalPeriodTokens) }}</span>
      <span class="cost">{{ formatCost(activeBreakdown.totalCost) }}</span>
    </template>

    <div class="toolbar">
      <KitTabs
        v-model="viewMode"
        :items="modeTabs"
        variant="segmented"
        size="sm"
        surface="inset"
        aria-label="Группировка AI-расходов"
      />

      <KitTabs
        v-if="llm.periods"
        v-model="period"
        :items="periodTabs"
        variant="segmented"
        size="sm"
        surface="inset"
        aria-label="Период AI-расходов"
      />
    </div>

    <ul v-if="allRows.length" class="rows">
      <li v-for="item in rows" :key="item.key" class="row">
        <div class="row-top">
          <div class="action-group" :title="item.code ? `${item.label} (${item.code})` : item.label">
            <span class="action-label">{{ item.label }}</span>
            <code v-if="item.code" class="action-code">{{ item.code }}</code>
          </div>
          <span class="tokens">{{ formatTokens(item.tokens) }}</span>
          <span class="row-cost">
            {{ formatCost(item.cost) }}
            <span v-if="costShare(item.cost)" class="share">{{ costShare(item.cost) }}</span>
          </span>
        </div>
        <div class="bar">
          <div class="bar-fill" :style="{ width: `${barWidth(item)}%` }" />
        </div>
      </li>
    </ul>
    <KitEmpty
      v-else
      compact
      icon="mdi:sparkles"
      title="За выбранный период AI-запросов не было"
    />

    <KitBtn
      v-if="hiddenCount > 0"
      variant="outline"
      size="sm"
      block
      class="toggle"
      @click="expanded = !expanded"
    >
      <Icon :icon="expanded ? 'mdi:chevron-up' : 'mdi:chevron-down'" />
      <span>{{ expanded ? 'Свернуть' : `Показать все (ещё ${hiddenCount})` }}</span>
    </KitBtn>
  </KitPanel>
</template>

<style scoped>
.meta-tokens {
  font-size: 12px;
  color: var(--fg-secondary-color, #8e867b);
  margin-right: 8px;
  font-variant-numeric: tabular-nums;
}

.cost {
  font-size: 14px;
  font-weight: 700;
  color: var(--fg-accent-color, #4b8266);
  font-variant-numeric: tabular-nums;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.rows {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.row-top {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: baseline;
  gap: 10px;
  font-size: 12.5px;
}

.action-group {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.action-label {
  font-weight: 500;
  color: var(--fg-primary-color, #4a443c);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.action-code {
  font-size: 10.5px;
  color: var(--fg-secondary-color, #8e867b);
  background: var(--bg-primary-color, #f3efe9);
  padding: 1px 5px;
  border-radius: 4px;
  flex-shrink: 0;
}

.tokens {
  color: var(--fg-secondary-color, #8e867b);
  font-variant-numeric: tabular-nums;
}

.row-cost {
  text-align: right;
  font-weight: 600;
  color: var(--fg-accent-color, #4b8266);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.share {
  font-size: 11px;
  font-weight: 500;
  color: var(--fg-secondary-color, #8e867b);
  margin-left: 4px;
}

.bar {
  height: 4px;
  border-radius: 999px;
  background: var(--bg-primary-color, #f3efe9);
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--fg-highlight-color, #c2a14d);
}

.toggle {
  margin-top: 12px;
}
</style>
