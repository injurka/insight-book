<script setup lang="ts">
import type { WordAnalysisFeedbackQuery, WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { KitBtn, KitError, KitPagination } from '@injurka/insight-book-ui-kit'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import WordAnalysisFeedbackControls from './word-analysis-feedback-controls.vue'
import WordAnalysisFeedbackDetail from './word-analysis-feedback-detail.vue'
import WordAnalysisFeedbackOverview from './word-analysis-feedback-overview.vue'
import WordAnalysisFeedbackTable from './word-analysis-feedback-table.vue'

const { admin } = useRepos()

const page = ref(1)
const criteria = ref<WordAnalysisFeedbackQuery>({ scope: 'current', filter: 'all', sort: 'recent' })
const queue = shallowRef<WordAnalysisFeedbackQueue>()
const overview = shallowRef<WordAnalysisFeedbackQueue['overview']>()
const selected = shallowRef<WordAnalysisFeedbackQueue['data'][number]>()
const loading = ref(false)
const error = ref('')
let request: AbortController | undefined
const formatNumber = new Intl.NumberFormat('ru-RU')

const selectedKey = computed(() => selected.value ? `${selected.value.cacheKey}:${selected.value.revision}` : undefined)
const totalPages = computed(() => queue.value ? Math.max(1, Math.ceil(queue.value.total / queue.value.limit)) : 1)

watch([page, criteria], () => {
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
    <header class="queue-header">
      <h1>Оценки разборов</h1>
      <KitBtn variant="ghost" :disabled="loading" @click="load">
        {{ loading ? 'Обновляем…' : 'Обновить оценки' }}
      </KitBtn>
    </header>

    <div class="scope" role="group" aria-label="Версии разборов">
      <KitBtn
        :variant="criteria.scope === 'current' ? 'secondary' : 'ghost'"
        :aria-pressed="criteria.scope === 'current'"
        @click="criteria.scope !== 'current' && updateCriteria({ ...criteria, scope: 'current' })"
      >
        Текущие версии
      </KitBtn>
      <KitBtn
        :variant="criteria.scope === 'history' ? 'secondary' : 'ghost'"
        :aria-pressed="criteria.scope === 'history'"
        @click="criteria.scope !== 'history' && updateCriteria({ ...criteria, scope: 'history' })"
      >
        История
      </KitBtn>
    </div>

    <WordAnalysisFeedbackOverview v-if="overview" :overview="overview" :history="criteria.scope === 'history'" />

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
        {{ overview?.revisions ? 'По этим условиям ничего не найдено.' : criteria.scope === 'history' ? 'Пока нет оценок прошлых версий.' : 'У текущих версий пока нет оценок.' }}
      </p>
      <section v-if="selected" :key="selectedKey" class="selected-analysis">
        <header class="queue-header">
          <h2>{{ selected.word }} · {{ selected.language }} → {{ selected.targetLanguage }}</h2>
          <KitBtn variant="ghost" @click="selected = undefined">
            Закрыть разбор
          </KitBtn>
        </header>
        <WordAnalysisFeedbackDetail :report="selected" @refresh="load" />
      </section>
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
.queue,
.results {
  display: grid;
  min-width: 0;
  gap: 16px;
}

.queue {
  gap: 28px;
}

.scope {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.selected-analysis {
  display: grid;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 12px;
  background: var(--bg-secondary-color);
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
