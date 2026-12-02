<script setup lang="ts">
import { computed } from 'vue'

export interface Props {
  type?: 'text' | 'table-row' | 'table' | 'card' | 'stat-card' | 'avatar' | 'form-item'
  count?: number
  height?: string | number
  width?: string | number
}

const props = withDefaults(defineProps<Props>(), {
  type: 'text',
  count: 1,
})

const TABLE_COLUMNS = ['6%', '22%', '24%', '12%', '12%', '14%', '10%']

const customStyle = computed(() => {
  const style: Record<string, string> = {}

  if (props.height !== undefined)
    style.height = typeof props.height === 'number' ? `${props.height}px` : props.height

  if (props.width !== undefined)
    style.width = typeof props.width === 'number' ? `${props.width}px` : props.width

  return style
})
</script>

<template>
  <div
    class="kit-skeleton-group"
    :class="{ 'kit-skeleton-group--card': type === 'card' || type === 'stat-card' }"
    aria-busy="true"
  >
    <template v-if="type === 'table-row' || type === 'table'">
      <div class="kit-skeleton-table">
        <div class="kit-skeleton-table-header">
          <div
            v-for="(colWidth, idx) in TABLE_COLUMNS"
            :key="`h-${idx}`"
            class="kit-skeleton-cell"
            :style="{ width: colWidth }"
          >
            <div class="kit-skeleton-bone kit-skeleton-bone--header" />
          </div>
        </div>
        <div v-for="i in count" :key="i" class="kit-skeleton-table-row">
          <div
            v-for="(colWidth, idx) in TABLE_COLUMNS"
            :key="`r-${i}-${idx}`"
            class="kit-skeleton-cell"
            :style="{ width: colWidth }"
          >
            <div class="kit-skeleton-bone kit-skeleton-bone--cell" />
          </div>
        </div>
      </div>
    </template>

    <template v-else-if="type === 'card' || type === 'stat-card'">
      <div v-for="i in count" :key="i" class="kit-skeleton-card">
        <div class="kit-skeleton-bone kit-skeleton-card__value" />
        <div class="kit-skeleton-bone kit-skeleton-card__label" />
      </div>
    </template>

    <template v-else-if="type === 'form-item'">
      <div v-for="i in count" :key="i" class="kit-skeleton-form-item">
        <div class="kit-skeleton-bone kit-skeleton-form-label" />
        <div class="kit-skeleton-bone kit-skeleton-form-input" />
      </div>
    </template>

    <template v-else-if="type === 'avatar'">
      <div
        v-for="i in count"
        :key="i"
        class="kit-skeleton-bone kit-skeleton-avatar"
        :style="customStyle"
      />
    </template>

    <template v-else>
      <div
        v-for="i in count"
        :key="i"
        class="kit-skeleton-bone kit-skeleton-text"
        :style="customStyle"
      />
    </template>
  </div>
</template>

<style scoped>
@keyframes kit-skeleton-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

.kit-skeleton-group {
  width: 100%;
}

.kit-skeleton-group--card {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}

.kit-skeleton-bone {
  background: linear-gradient(
    90deg,
    rgba(74, 68, 60, 0.08) 25%,
    rgba(255, 255, 255, 0.35) 50%,
    rgba(74, 68, 60, 0.08) 75%
  );
  background-size: 200% 100%;
  animation: kit-skeleton-shimmer 1.5s infinite linear;
  border-radius: 4px;
}

.kit-skeleton-text {
  width: 100%;
  height: 16px;
}

.kit-skeleton-text + .kit-skeleton-text {
  margin-top: 8px;
}

.kit-skeleton-avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
}

.kit-skeleton-table {
  width: 100%;
}

.kit-skeleton-table-header {
  display: flex;
  align-items: center;
  padding: 10px 12px;
  gap: 12px;
  border-bottom: 1px solid var(--border-primary-color, #c7c0b6);
}

.kit-skeleton-table-row {
  display: flex;
  align-items: center;
  padding: 10px 12px;
  gap: 12px;
  border-bottom: 1px solid var(--border-secondary-color, #d9d1c7);
}

.kit-skeleton-cell {
  display: flex;
  align-items: center;
}

.kit-skeleton-bone--header {
  width: 100%;
  height: 12px;
  border-radius: 3px;
}

.kit-skeleton-bone--cell {
  width: 100%;
  height: 16px;
}

.kit-skeleton-card {
  border-radius: 8px;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  background: var(--bg-secondary-color, #e8e2d9);
  padding: 20px;
  flex: 1 1 200px;
  min-width: 200px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.kit-skeleton-card__value {
  width: 60px;
  height: 38px;
  border-radius: 6px;
}

.kit-skeleton-card__label {
  width: 120px;
  height: 16px;
  margin-top: 4px;
}

.kit-skeleton-form-item {
  margin-bottom: 20px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kit-skeleton-form-label {
  width: 110px;
  height: 14px;
}

.kit-skeleton-form-input {
  width: 100%;
  height: 38px;
  border-radius: 6px;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
}
</style>
