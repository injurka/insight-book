<script setup lang="ts">
import type { WordAnalysisFeedbackQuery } from '@injurka/insight-book-contracts'
import type { SelectOption, TabItem } from '@injurka/insight-book-ui-kit'
import { WordAnalysisFeedbackSortSchema } from '@injurka/insight-book-contracts'
import { KitBtn, KitInput, KitSelect, KitTabs } from '@injurka/insight-book-ui-kit'
import { computed, ref, watch } from 'vue'

type FeedbackFilter = NonNullable<WordAnalysisFeedbackQuery['filter']>

interface Props {
  criteria: WordAnalysisFeedbackQuery
}

const props = defineProps<Props>()
const emit = defineEmits<{ update: [criteria: WordAnalysisFeedbackQuery] }>()
const search = ref(props.criteria.search ?? '')

const filterItems: TabItem<FeedbackFilter>[] = [
  { value: 'all', label: 'Все' },
  { value: 'reported', label: 'С дизлайками' },
  { value: 'positive', label: 'Только лайки' },
]

const activeFilter = computed<FeedbackFilter>({
  get: () => props.criteria.filter ?? 'all',
  set: filter => update({ filter }),
})

const sortOptions = computed<SelectOption[]>(() => [
  {
    value: 'recent',
    label: props.criteria.filter === 'reported' ? 'Сначала свежие дизлайки' : 'Сначала свежие оценки',
  },
  { value: 'downvotes', label: 'Больше дизлайков' },
  { value: 'upvotes', label: 'Больше лайков' },
])

watch(() => props.criteria.search, (value) => {
  const next = value ?? ''

  if (next !== search.value)
    search.value = next
})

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

function changeSort(value: string) {
  const result = WordAnalysisFeedbackSortSchema.safeParse(value)

  if (result.success)
    update({ sort: result.data })
}
</script>

<template>
  <div class="controls">
    <KitTabs
      v-model="activeFilter"
      :items="filterItems"
      variant="segmented"
      size="sm"
      aria-label="Фильтр по оценкам"
    />

    <form class="search" role="search" @submit.prevent="submitSearch">
      <KitInput
        v-model="search"
        icon="mdi:magnify"
        clearable
        maxlength="100"
        aria-label="Поиск по слову"
        placeholder="Поиск по слову..."
        @clear="clearSearch"
      />
      <KitBtn variant="outline" type="submit">
        Найти
      </KitBtn>
    </form>

    <div class="sort">
      <KitSelect
        :model-value="criteria.sort ?? 'recent'"
        :options="sortOptions"
        aria-label="Сортировка"
        @update:model-value="changeSort"
      />
    </div>
  </div>
</template>

<style scoped>
.controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 12px;
}

.search {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 260px;
  min-width: 0;
}

.sort {
  width: 240px;
  max-width: 100%;
  flex-shrink: 0;
}
</style>
