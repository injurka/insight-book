<script setup lang="ts">
import type { WordAnalysisFeedbackQuery, WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import type { TabItem } from '@injurka/insight-book-ui-kit'
import { Icon } from '@iconify/vue'
import {
  KitBadge,
  KitBtn,
  KitEmpty,
  KitError,
  KitPageHeader,
  KitPagination,
  KitPanel,
  KitSkeleton,
  KitTabs,
} from '@injurka/insight-book-ui-kit'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useListQuery } from '~/01.shared/composables/use-list-query'
import WordAnalysisFeedbackControls from './word-analysis-feedback-controls.vue'
import WordAnalysisFeedbackDetail from './word-analysis-feedback-detail.vue'
import WordAnalysisFeedbackOverview from './word-analysis-feedback-overview.vue'
import WordAnalysisFeedbackTable from './word-analysis-feedback-table.vue'

type FeedbackScope = NonNullable<WordAnalysisFeedbackQuery['scope']>

const query = useListQuery()
const { admin } = useRepos()

const page = ref(query.pageNumber())
const criteria = ref<WordAnalysisFeedbackQuery>({
  scope: query.read('scope') === 'history' ? 'history' : 'current',
  filter: query.read('filter') === 'reported' ? 'reported' : query.read('filter') === 'positive' ? 'positive' : 'all',
  sort: query.read('sort') === 'downvotes' ? 'downvotes' : query.read('sort') === 'upvotes' ? 'upvotes' : 'recent',
  search: query.read('q').slice(0, 100) || undefined,
})
const queue = shallowRef<WordAnalysisFeedbackQueue>()
const overview = shallowRef<WordAnalysisFeedbackQueue['overview']>()
const selected = shallowRef<WordAnalysisFeedbackQueue['data'][number]>()
const loading = ref(false)
const error = ref('')
let request: AbortController | undefined
const formatNumber = new Intl.NumberFormat('ru-RU')

const scopeTabs: TabItem<FeedbackScope>[] = [
  { value: 'current', label: 'Текущие версии', icon: 'mdi:check-decagram-outline' },
  { value: 'history', label: 'История', icon: 'mdi:history' },
]

const activeScope = computed<FeedbackScope>({
  get: () => criteria.value.scope ?? 'current',
  set: scope => updateCriteria({ ...criteria.value, scope }),
})
const selectedKey = computed(() => selected.value ? `${selected.value.cacheKey}:${selected.value.revision}` : undefined)
const totalPages = computed(() => queue.value ? Math.max(1, Math.ceil(queue.value.total / queue.value.limit)) : 1)
const emptyMessage = computed(() => {
  if (overview.value?.revisions)
    return 'По этим условиям ничего не найдено.'

  return criteria.value.scope === 'history'
    ? 'Пока нет оценок прошлых версий.'
    : 'У текущих версий пока нет оценок.'
})

watch([page, criteria], () => {
  const { scope, filter, sort, search } = criteria.value
  query.replace({
    scope,
    filter,
    sort,
    q: search || undefined,
    page: page.value,
  })
  queue.value = undefined
  void load()
}, { immediate: true })

function updateCriteria(value: WordAnalysisFeedbackQuery) {
  if (criteria.value.scope !== value.scope)
    overview.value = undefined

  selected.value = undefined
  page.value = 1
  criteria.value = value
}
async function load() {
  request?.abort()
  const controller = new AbortController()
  request = controller
  loading.value = true
  error.value = ''

  try {
    const result = await admin.listWordAnalysisFeedback({ ...criteria.value, page: page.value }, controller.signal)

    if (controller.signal.aborted)
      return

    overview.value = result.overview

    if (selected.value) {
      const match = result.data.find(row => row.cacheKey === selected.value?.cacheKey && row.revision === selected.value.revision)

      if (match)
        selected.value = match
    }

    const lastPage = Math.max(1, Math.ceil(result.total / result.limit))

    if (page.value > lastPage)
      page.value = lastPage
    else
      queue.value = result
  }
  catch (cause) {
    if (!controller.signal.aborted)
      error.value = cause instanceof Error ? cause.message : 'Не удалось загрузить оценки'
  }
  finally {
    if (!controller.signal.aborted)
      loading.value = false
  }
}

onScopeDispose(() => request?.abort())
</script>

<template>
  <section class="queue">
    <KitPageHeader
      title="Оценки разборов"
      subtitle="Качество кэшированных AI-разборов слов, причины дизлайков и перегенерация"
      icon="mdi:thumbs-up-down-outline"
    >
      <template #actions>
        <KitBtn
          variant="outline"
          size="sm"
          :loading="loading"
          @click="load"
        >
          <Icon v-if="!loading" icon="mdi:refresh" />
          <span>Обновить</span>
        </KitBtn>
      </template>
    </KitPageHeader>

    <div class="tabs-row">
      <KitTabs
        v-model="activeScope"
        :items="scopeTabs"
        aria-label="Версии разборов"
      />
    </div>

    <WordAnalysisFeedbackOverview
      v-if="overview"
      :overview="overview"
      :history="criteria.scope === 'history'"
    />
    <div v-else-if="loading" class="overview-skeleton">
      <KitSkeleton
        v-for="i in 4"
        :key="i"
        height="104px"
        border-radius="10px"
      />
    </div>

    <section class="results" aria-labelledby="feedback-results">
      <div class="results-head">
        <h2 id="feedback-results" class="results-title">
          Оценённые версии
        </h2>
        <KitBadge v-if="queue" variant="neutral" pill>
          Найдено: {{ formatNumber.format(queue.total) }}
        </KitBadge>
      </div>

      <WordAnalysisFeedbackControls :criteria="criteria" @update="updateCriteria" />

      <KitError v-if="error" :message="error" />

      <KitPanel
        v-if="selected"
        :key="selectedKey"
        :title="`${selected.word} · ${selected.language} → ${selected.targetLanguage}`"
        icon="mdi:text-box-search-outline"
      >
        <template #actions>
          <KitBtn
            variant="ghost"
            size="sm"
            @click="selected = undefined"
          >
            <Icon icon="mdi:close" />
            <span>Закрыть</span>
          </KitBtn>
        </template>
        <WordAnalysisFeedbackDetail :report="selected" @refresh="load" />
      </KitPanel>

      <div v-if="!queue && loading" class="results-skeleton">
        <KitSkeleton type="table" :count="5" />
      </div>

      <KitEmpty
        v-else-if="queue && queue.total === 0"
        icon="mdi:thumbs-up-down-outline"
        :title="emptyMessage"
      />

      <WordAnalysisFeedbackTable
        v-if="queue?.data.length"
        :selected="selectedKey"
        :rows="queue.data"
        :loading="loading"
        :show-last-downvote="criteria.filter === 'reported'"
        @select="selected = $event"
      />

      <KitPagination v-if="totalPages > 1" v-model:page="page" :total-pages="totalPages" />
    </section>
  </section>
</template>

<style scoped>
.queue {
  display: flex;
  flex-direction: column;
  gap: 22px;
  min-width: 0;
}

.tabs-row {
  display: flex;
  align-items: center;
}

.overview-skeleton {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 960px) {
  .overview-skeleton {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.results {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.results-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}

.results-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
}

.results-skeleton {
  min-width: 0;
}
</style>
