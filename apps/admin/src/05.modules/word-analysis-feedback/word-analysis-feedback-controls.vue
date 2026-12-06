<script setup lang="ts">
import type { WordAnalysisFeedbackQuery } from '@injurka/insight-book-contracts'
import { WordAnalysisFeedbackSortSchema } from '@injurka/insight-book-contracts'
import { KitBtn, KitInput } from '@injurka/insight-book-ui-kit'
import { ref } from 'vue'

interface Props {
  criteria: WordAnalysisFeedbackQuery
}

const props = defineProps<Props>()
const emit = defineEmits<{ update: [criteria: WordAnalysisFeedbackQuery] }>()
const search = ref(props.criteria.search ?? '')

const filters = [
  { value: 'all', label: 'Все' },
  { value: 'reported', label: 'С дизлайками' },
  { value: 'positive', label: 'Только лайки' },
] as const

function update(changes: WordAnalysisFeedbackQuery) {
  emit('update', { ...props.criteria, ...changes })
}

function submitSearch() {
  const term = search.value.trim()

  if (term !== (props.criteria.search ?? ''))
    update({ search: term })
}

function clearSearch() {
  search.value = ''
  submitSearch()
}

function changeSort(event: Event) {
  const result = WordAnalysisFeedbackSortSchema.safeParse((event.target as HTMLSelectElement).value)

  if (result.success)
    update({ sort: result.data })
}
</script>

<template>
  <div class="controls">
    <div class="filters" role="group" aria-label="Фильтр по оценкам">
      <KitBtn
        v-for="filter in filters"
        :key="filter.value"
        :variant="criteria.filter === filter.value ? 'secondary' : 'ghost'"
        :aria-pressed="criteria.filter === filter.value"
        @click="criteria.filter !== filter.value && update({ filter: filter.value })"
      >
        {{ filter.label }}
      </KitBtn>
    </div>

    <form class="search" role="search" @submit.prevent="submitSearch">
      <KitInput
        v-model="search"
        maxlength="100"
        aria-label="Поиск по слову"
        placeholder="Поиск по слову"
      />
      <KitBtn variant="outline" type="submit">
        Найти
      </KitBtn>
      <KitBtn v-if="search || criteria.search" variant="ghost" @click="clearSearch">
        Очистить
      </KitBtn>
    </form>

    <select
      class="sort"
      aria-label="Сортировка"
      :value="criteria.sort"
      @change="changeSort"
    >
      <option value="recent">
        {{ criteria.filter === 'reported' ? 'Сначала свежие дизлайки' : 'Сначала свежие оценки' }}
      </option>
      <option value="downvotes">
        Больше дизлайков
      </option>
      <option value="upvotes">
        Больше лайков
      </option>
    </select>
  </div>
</template>

<style scoped>
.controls,
.filters,
.search {
  display: flex;
  align-items: center;
  gap: 8px;
}

.controls,
.filters {
  flex-wrap: wrap;
}

.controls {
  gap: 10px 16px;
}

.filters {
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 9px;
}

.search {
  flex: 1 1 17rem;
}

.search input {
  min-width: 0;
  flex: 1;
}

.search button {
  min-height: 40px;
}

.sort {
  min-height: 40px;
  max-width: 100%;
  padding: 8px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 6px;
  background: var(--bg-primary-color);
  color: inherit;
  font: inherit;
  font-size: 0.875rem;
}

.sort:focus-visible {
  outline: 2px solid var(--border-focus-color);
  outline-offset: 2px;
}
</style>
