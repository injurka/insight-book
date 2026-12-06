<script setup lang="ts">
import type { WordAnalysisFeedbackQuery, WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { KitBtn, KitError, KitPagination } from '@injurka/insight-book-ui-kit'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import WordAnalysisFeedbackControls from './word-analysis-feedback-controls.vue'
import WordAnalysisFeedbackOverview from './word-analysis-feedback-overview.vue'
import WordAnalysisFeedbackTable from './word-analysis-feedback-table.vue'

const { admin } = useRepos()

const page = ref(1)
const criteria = ref<WordAnalysisFeedbackQuery>({ filter: 'all', sort: 'recent' })
const queue = shallowRef<WordAnalysisFeedbackQueue>()
const overview = shallowRef<WordAnalysisFeedbackQueue['overview']>()
const selected = ref<string>()
const loading = ref(false)
const error = ref('')
let request: AbortController | undefined
const formatNumber = new Intl.NumberFormat('ru-RU')

const totalPages = computed(() => queue.value ? Math.max(1, Math.ceil(queue.value.total / queue.value.limit)) : 1)

watch([page, criteria], () => {
  queue.value = undefined
  selected.value = undefined
  void load()
}, { immediate: true })

function updateCriteria(value: WordAnalysisFeedbackQuery) {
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
    <header class="queue-header">
      <h1>Оценки разборов</h1>
      <KitBtn variant="ghost" :disabled="loading" @click="load">
        {{ loading ? 'Обновляем…' : 'Обновить оценки' }}
      </KitBtn>
    </header>

    <WordAnalysisFeedbackOverview v-if="overview" :overview="overview" />

    <section class="results" aria-labelledby="feedback-results">
      <div class="queue-header">
        <h2 id="feedback-results">
          Оценённые версии
        </h2>
        <span v-if="queue" class="result-count" role="status">Найдено: {{ formatNumber.format(queue.total) }}</span>
      </div>
      <WordAnalysisFeedbackControls :criteria="criteria" @update="updateCriteria" />
      <KitError v-if="error" :message="error" />
      <p v-if="!queue && loading" class="state" role="status">
        Загружаем оценки…
      </p>
      <p v-else-if="queue && queue.total === 0" class="state" role="status">
        {{ overview?.revisions ? 'По этим условиям ничего не найдено.' : 'Пока нет оценок. Они появятся после первого голоса читателя.' }}
      </p>
      <WordAnalysisFeedbackTable
        v-if="queue?.data.length"
        v-model:selected="selected"
        :rows="queue.data"
        :loading="loading"
        :show-last-downvote="criteria.filter === 'reported'"
        @refresh="load"
      />
      <KitPagination v-if="totalPages > 1" v-model:page="page" :total-pages="totalPages" />
    </section>
  </section>
</template>

<style scoped>
.queue,
.results {
  display: grid;
  min-width: 0;
  gap: 16px;
}

.queue {
  gap: 28px;
}

.queue-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}

h1,
h2 {
  margin: 0;
}

h1 {
  font-size: clamp(1.45rem, 3vw, 2rem);
}

h2 {
  font-size: 1.15rem;
}

.result-count,
.state {
  color: var(--fg-secondary-color);
  font-size: 0.875rem;
}

.state {
  margin: 0;
  padding: 22px 14px;
  border: 1px dashed var(--border-secondary-color);
  border-radius: 12px;
  text-align: center;
}
</style>
