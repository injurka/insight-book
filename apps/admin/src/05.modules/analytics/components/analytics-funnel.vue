<script setup lang="ts">
import type { FunnelStepMetric } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitPanel } from '@injurka/insight-book-ui-kit'

interface Props {
  steps: FunnelStepMetric[]
  compact?: boolean
}

withDefaults(defineProps<Props>(), {
  compact: false,
})
</script>

<template>
  <KitPanel
    title="Воронка активации"
    :subtitle="compact ? undefined : 'За всё время · на каждом шаге учтены все предыдущие условия, независимо от порядка'"
    icon="mdi:filter-variant"
    :class="{ compact }"
  >
    <template v-if="$slots['header-action']" #actions>
      <slot name="header-action" />
    </template>

    <div class="list">
      <div
        v-for="(step, idx) in steps"
        :key="step.key"
        class="step"
        :title="step.description"
      >
        <div class="step-meta">
          <div class="step-left">
            <span class="step-index">{{ idx + 1 }}</span>
            <div class="step-texts">
              <span class="step-label">{{ step.label }}</span>
              <span v-if="!compact" class="step-desc">{{ step.description }}</span>
            </div>
          </div>

          <div class="step-right">
            <span v-if="idx > 0" class="step-conv" title="Конверсия с предыдущего шага">
              <Icon icon="mdi:arrow-right-thin" class="conv-icon" />
              {{ step.conversionFromPrev }}%
            </span>
            <span class="step-count">{{ step.count }}</span>
            <span class="step-pct">{{ step.percentOfTotal }}%</span>
          </div>
        </div>

        <div class="track">
          <div
            class="fill"
            :style="{ width: `${Math.max(step.percentOfTotal, step.count > 0 ? 3 : 0)}%` }"
          />
        </div>
      </div>
    </div>
  </KitPanel>
</template>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.compact .list {
  gap: 10px;
}

.step {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.step-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.step-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.step-index {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-primary-color, #c7c0b6);
  color: var(--fg-secondary-color, #8e867b);
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.step-texts {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.step-label {
  font-size: 14px;
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
  line-height: 1.25;
}

.step-desc {
  font-size: 12px;
  color: var(--fg-secondary-color, #8e867b);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.step-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.step-conv {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  font-size: 11px;
  font-weight: 600;
  color: var(--fg-secondary-color, #8e867b);
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 999px;
  padding: 2px 8px 2px 5px;
}

.conv-icon {
  font-size: 14px;
}

.step-count {
  font-size: 15px;
  font-weight: 700;
  color: var(--fg-primary-color, #4a443c);
  min-width: 28px;
  text-align: right;
}

.step-pct {
  font-size: 12px;
  font-weight: 600;
  color: var(--fg-accent-color, #4b8266);
  min-width: 38px;
  text-align: right;
}

.track {
  height: 10px;
  border-radius: 999px;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  overflow: hidden;
}

.fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #4b8266 0%, #6ea588 100%);
  transition: width 0.35s ease;
}
</style>
