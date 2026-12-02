<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed } from 'vue'

export interface Props {
  page: number
  totalPages: number
  totalVisible?: number
}
type PageItem = number | 'ellipsis-left' | 'ellipsis-right'

const props = withDefaults(defineProps<Props>(), {
  totalVisible: 7,
})
const emit = defineEmits<{
  'update:page': [page: number]
}>()

const pageItems = computed<PageItem[]>(() => {
  const total = props.totalPages
  const current = props.page
  const maxVisible = Math.max(5, props.totalVisible)

  if (total <= maxVisible)
    return buildRange(1, total)

  const sideSlots = maxVisible - 4
  const half = Math.floor(sideSlots / 2)
  let start = Math.max(2, current - half)
  const end = Math.min(total - 1, start + sideSlots - 1)
  start = Math.max(2, end - sideSlots + 1)

  const items: PageItem[] = [1]

  if (start > 2)
    items.push('ellipsis-left')

  items.push(...buildRange(start, end))

  if (end < total - 1)
    items.push('ellipsis-right')

  items.push(total)

  return items
})

function buildRange(start: number, end: number): number[] {
  const result: number[] = []

  for (let i = start; i <= end; i += 1)
    result.push(i)

  return result
}
function goTo(target: number) {
  if (target < 1 || target > props.totalPages || target === props.page)
    return

  emit('update:page', target)
}
</script>

<template>
  <nav v-if="totalPages > 1" class="kit-pagination" aria-label="Pagination">
    <button
      type="button"
      class="kit-pagination__btn"
      :disabled="page <= 1"
      aria-label="Previous page"
      @click="goTo(page - 1)"
    >
      <Icon icon="mdi:chevron-left" />
    </button>

    <template v-for="item in pageItems" :key="item">
      <span v-if="typeof item !== 'number'" class="kit-pagination__ellipsis">…</span>
      <button
        v-else
        type="button"
        class="kit-pagination__btn"
        :class="{ 'kit-pagination__btn--active': item === page }"
        :aria-current="item === page ? 'page' : undefined"
        @click="goTo(item)"
      >
        {{ item }}
      </button>
    </template>

    <button
      type="button"
      class="kit-pagination__btn"
      :disabled="page >= totalPages"
      aria-label="Next page"
      @click="goTo(page + 1)"
    >
      <Icon icon="mdi:chevron-right" />
    </button>
  </nav>
</template>

<style scoped>
.kit-pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin-top: 24px;
  flex-wrap: wrap;
}

.kit-pagination__btn {
  appearance: none;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--fg-primary-color, #4a443c);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 32px;
  height: 32px;
  padding: 0 8px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.kit-pagination__btn:hover:not(:disabled):not(.kit-pagination__btn--active) {
  background-color: var(--bg-hover-color, #d9d1c7);
}

.kit-pagination__btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.kit-pagination__btn--active {
  background-color: var(--bg-action-hover-color, #5a9c7b);
  color: #ffffff;
}

.kit-pagination__ellipsis {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  color: var(--fg-secondary-color, #8e867b);
  font-size: 13px;
  user-select: none;
}
</style>
