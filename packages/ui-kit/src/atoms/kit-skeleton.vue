<script setup lang="ts">
import { computed } from 'vue'

export interface Props {
  type?: 'text' | 'table-row' | 'table' | 'card' | 'stat-card' | 'avatar' | 'form-item'
  count?: number
  height?: string | number
  width?: string | number
  borderRadius?: string | number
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

  if (props.borderRadius !== undefined)
    style.borderRadius = typeof props.borderRadius === 'number' ? `${props.borderRadius}px` : props.borderRadius

  return style
})
</script>

<template>
  <div
    class="skeleton-group"
    :class="{ 'is-card': type === 'card' || type === 'stat-card' }"
    aria-busy="true"
  >
    <template v-if="type === 'table-row' || type === 'table'">
      <div class="skeleton-table">
        <div class="table-header">
          <div
            v-for="(colWidth, idx) in TABLE_COLUMNS"
            :key="`h-${idx}`"
            class="cell"
            :style="{ width: colWidth }"
          >
            <div class="bone bone-header" />
          </div>
        </div>
        <div v-for="i in count" :key="i" class="table-row">
          <div
            v-for="(colWidth, idx) in TABLE_COLUMNS"
            :key="`r-${i}-${idx}`"
            class="cell"
            :style="{ width: colWidth }"
          >
            <div class="bone bone-cell" />
          </div>
        </div>
      </div>
    </template>

    <template v-else-if="type === 'card' || type === 'stat-card'">
      <div v-for="i in count" :key="i" class="skeleton-card">
        <div class="bone card-value" />
        <div class="bone card-label" />
      </div>
    </template>

    <template v-else-if="type === 'form-item'">
      <div v-for="i in count" :key="i" class="form-item">
        <div class="bone form-label" />
        <div class="bone form-input" />
      </div>
    </template>

    <template v-else-if="type === 'avatar'">
      <div
        v-for="i in count"
        :key="i"
        class="bone avatar"
        :style="customStyle"
      />
    </template>

    <template v-else>
      <div
        v-for="i in count"
        :key="i"
        class="bone text"
        :style="customStyle"
      />
    </template>
  </div>
</template>

<style scoped>
@keyframes shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

.skeleton-group {
  width: 100%;
}

.is-card {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}

.bone {
  background: linear-gradient(
    90deg,
    rgba(74, 68, 60, 0.08) 25%,
    rgba(255, 255, 255, 0.35) 50%,
    rgba(74, 68, 60, 0.08) 75%
  );
  background-size: 200% 100%;
  animation: shimmer 1.5s infinite linear;
  border-radius: 4px;
}

.text {
  width: 100%;
  height: 16px;
}

.text + .text {
  margin-top: 8px;
}

.avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
}

.skeleton-table {
  width: 100%;
}

.table-header {
  display: flex;
  align-items: center;
  padding: 10px 12px;
  gap: 12px;
  border-bottom: 1px solid var(--border-primary-color, #c7c0b6);
}

.table-row {
  display: flex;
  align-items: center;
  padding: 10px 12px;
  gap: 12px;
  border-bottom: 1px solid var(--border-secondary-color, #d9d1c7);
}

.cell {
  display: flex;
  align-items: center;
}

.bone-header {
  width: 100%;
  height: 12px;
  border-radius: 3px;
}

.bone-cell {
  width: 100%;
  height: 16px;
}

.skeleton-card {
  border-radius: 10px;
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

.card-value {
  width: 60px;
  height: 38px;
  border-radius: 6px;
}

.card-label {
  width: 120px;
  height: 16px;
  margin-top: 4px;
}

.form-item {
  margin-bottom: 20px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-label {
  width: 110px;
  height: 14px;
}

.form-input {
  width: 100%;
  height: 38px;
  border-radius: 6px;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
}
</style>
