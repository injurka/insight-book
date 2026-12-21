<script setup lang="ts" generic="T extends { id: string }">
import { Icon } from '@iconify/vue'
import { KitBtn, KitEmpty } from '@injurka/insight-book-ui-kit'

interface Props<V> { items: V[], empty: string, remove: string, active: (item: V) => boolean, title: (item: V) => string }
defineProps<Props<T>>()
const emit = defineEmits<{ select: [item: T], remove: [id: string] }>()
</script>

<template>
  <KitEmpty
    v-if="!items.length"
    compact
    icon="mdi:history"
    :title="empty"
  />
  <div v-for="item in items" :key="item.id" class="entry">
    <button
      type="button"
      class="select"
      :aria-current="active(item)"
      @click="emit('select', item)"
    >
      <b>{{ title(item) }}</b><slot :item="item" />
    </button>
    <KitBtn
      icon
      variant="ghost-danger"
      :aria-label="`${remove} ${title(item)}`"
      @click="emit('remove', item.id)"
    >
      <Icon icon="mdi:delete-outline" />
    </KitBtn>
  </div>
</template>

<style scoped>
.entry {
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid var(--border-secondary-color);
}
.select {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  text-align: start;
  background: none;
  color: var(--fg-secondary-color);
  border: 0;
  font: inherit;
  font-size: 0.86rem;
  padding: 12px 6px;
  cursor: pointer;
}
b {
  display: block;
  font-size: 1rem;
  color: var(--fg-primary-color);
  margin-bottom: 4px;
}
.select:hover b,
.select[aria-current='true'] b {
  color: var(--fg-accent-color);
}
</style>
