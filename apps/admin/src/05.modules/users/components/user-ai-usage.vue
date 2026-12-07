<script setup lang="ts">
import type { AdminUserDetailedAnalytics } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitBtn, KitEmpty, KitPanel } from '@injurka/insight-book-ui-kit'
import { computed, ref } from 'vue'
import { formatCost, formatTokens, getLlmActionLabel } from '~/03.domain/user'

interface Props {
  llm: AdminUserDetailedAnalytics['llm']
}

const props = defineProps<Props>()

const COLLAPSED_LIMIT = 7

const expanded = ref(false)

const hiddenCount = computed(() => Math.max(0, props.llm.byAction.length - COLLAPSED_LIMIT))
const rows = computed(() => (expanded.value ? props.llm.byAction : props.llm.byAction.slice(0, COLLAPSED_LIMIT)))
const maxTokens = computed(() => Math.max(1, ...props.llm.byAction.map(a => a.inputTokens + a.outputTokens)))

function share(inputTokens: number, outputTokens: number): number {
  return Math.round(((inputTokens + outputTokens) / maxTokens.value) * 100)
}
</script>

<template>
  <KitPanel title="Использование AI" icon="mdi:sparkles">
    <template #meta>
      <span class="cost">{{ formatCost(llm.totalCost) }}</span>
    </template>

    <ul v-if="llm.byAction.length" class="rows">
      <li v-for="item in rows" :key="item.action" class="row">
        <div class="row-top">
          <div class="action-group" :title="getLlmActionLabel(item.action) ? `${getLlmActionLabel(item.action)} (${item.action})` : item.action">
            <span class="action-label">{{ getLlmActionLabel(item.action) ?? item.action }}</span>
            <code v-if="getLlmActionLabel(item.action)" class="action-code">{{ item.action }}</code>
          </div>
          <span class="tokens">{{ formatTokens(item.inputTokens + item.outputTokens) }}</span>
          <span class="row-cost">{{ formatCost(item.cost) }}</span>
        </div>
        <div class="bar">
          <div class="bar-fill" :style="{ width: `${share(item.inputTokens, item.outputTokens)}%` }" />
        </div>
      </li>
    </ul>
    <KitEmpty
      v-else
      compact
      icon="mdi:sparkles"
      title="AI-запросов пока не было"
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
.cost {
  font-size: 14px;
  font-weight: 700;
  color: var(--fg-accent-color, #4b8266);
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
  grid-template-columns: minmax(0, 1fr) auto 64px;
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
}

.row-cost {
  text-align: right;
  font-weight: 600;
  color: var(--fg-accent-color, #4b8266);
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
