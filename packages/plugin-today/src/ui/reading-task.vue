<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import { computed, ref, watch } from 'vue'
import { useText } from '../locales'
import { useToday } from '../model/runtime'

interface Props {
  book: LearningBook
  page: number
}

const props = defineProps<Props>()

const { api, day, active, record } = useToday()
const t = useText()

const id = computed(() => `core:read-${props.book.id}`)

const visible = ref(active.value === id.value)

const task = computed(() => day.value?.tasks[id.value])

watch([id, () => props.page], ([newId, page], [oldId, previous]) => {
  if (newId !== oldId)
    visible.value = false

  if (visible.value && page === previous + 1 && active.value === oldId)
    record(oldId, String(previous))
})
</script>

<template>
  <div v-if="visible && task" class="reading-task">
    <button v-if="task.items.length < task.total && !task.items.includes(String(page))" type="button" @click="record(id, String(page))">
      ✓ {{ t('readPage') }}
    </button>
    <button type="button" @click="api.openPlugin()">
      {{ t('name') }} {{ task.items.length }}/{{ task.total }} →
    </button>
    <button :aria-label="t('close')" type="button" @click="visible = false">
      ×
    </button>
  </div>
</template>

<style scoped>
.reading-task {
  position: fixed;
  z-index: 41;
  bottom: calc(68px + env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  max-width: 96vw;
  display: flex;
  align-items: center;
  width: max-content;
  background: var(--bg-secondary-color);
  border: 1px solid var(--border-primary-color);
  border-radius: 14px;
  box-shadow: 0 6px 26px #0002;
}
button {
  padding: 9px;
  color: var(--fg-accent-color);
  background: none;
  border: none;
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}
</style>
