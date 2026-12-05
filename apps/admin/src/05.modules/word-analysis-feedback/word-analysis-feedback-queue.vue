<script setup lang="ts">
import type { WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { Icon } from '@iconify/vue'
import { KitBtn, KitError, KitPagination } from '@injurka/insight-book-ui-kit'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import WordAnalysisFeedbackDetail from './word-analysis-feedback-detail.vue'

const { admin } = useRepos()

const page = ref(1)
const queue = shallowRef<WordAnalysisFeedbackQueue>()
const selected = ref<string>()
const loading = ref(false)
const error = ref('')
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
let request: AbortController | undefined

const totalPages = computed(() => queue.value ? Math.max(1, Math.ceil(queue.value.total / queue.value.limit)) : 1)

watch(page, () => {
  selected.value = undefined
  void load()
}, { immediate: true })

const rowKey = (row: WordAnalysisFeedbackQueue['data'][number]) => `${row.cacheKey}:${row.revision}`
async function load() {
  request?.abort()
  const controller = new AbortController()
  request = controller
  loading.value = true
  error.value = ''

  try {
    const result = await admin.listWordAnalysisFeedback(page.value, controller.signal)

    if (controller.signal.aborted)
      return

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
        {{ loading ? 'Обновляем…' : 'Обновить список' }}
      </KitBtn>
    </header>

    <KitError v-if="error" :message="error" />
    <p v-if="!queue && loading" role="status">
      Загружаем оценки…
    </p>
    <p v-else-if="queue && queue.total === 0" class="empty" role="status">
      Пока нет разборов с дизлайками.
    </p>

    <div v-if="queue?.data.length" class="queue-table" :aria-busy="loading">
      <table>
        <thead>
          <tr>
            <th scope="col">
              Слово
            </th>
            <th scope="col">
              Языки
            </th>
            <th scope="col">
              Оценки
            </th>
            <th scope="col">
              Последний дизлайк
            </th>
            <th scope="col">
              Версия
            </th>
            <th scope="col">
              Разбор
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-for="row in queue.data" :key="rowKey(row)">
            <tr class="queue-row" :class="{ 'queue-row--open': selected === rowKey(row) }">
              <td class="word">
                {{ row.word }}
              </td>
              <td class="languages">
                {{ row.language }} → {{ row.targetLanguage }}
              </td>
              <td>
                <div class="counts" :aria-label="`Лайков: ${row.upvotes}, дизлайков: ${row.downvotes}`">
                  <span class="votes-up"><Icon icon="mdi:thumb-up-outline" aria-hidden="true" /> {{ row.upvotes }}</span>
                  <span class="votes-down"><Icon icon="mdi:thumb-down-outline" aria-hidden="true" /> {{ row.downvotes }}</span>
                </div>
              </td>
              <td class="vote-date">
                <time :datetime="row.lastDownvoteAt">{{ date.format(new Date(row.lastDownvoteAt)) }}</time>
              </td>
              <td>
                <span class="version" :class="{ 'version--current': row.current }">{{ row.current ? 'Текущая' : 'Из истории' }}</span>
              </td>
              <td>
                <KitBtn
                  variant="ghost"
                  :aria-expanded="selected === rowKey(row)"
                  @click="selected = selected === rowKey(row) ? undefined : rowKey(row)"
                >
                  {{ selected === rowKey(row) ? 'Свернуть' : 'Открыть' }}
                </KitBtn>
              </td>
            </tr>
            <tr v-if="selected === rowKey(row)">
              <td colspan="6" class="detail-cell">
                <WordAnalysisFeedbackDetail :report="row" @refresh="load" />
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>

    <KitPagination v-if="totalPages > 1" v-model:page="page" :total-pages="totalPages" />
  </section>
</template>

<style scoped>
.queue {
  display: grid;
  min-width: 0;
  gap: 18px;
}

.queue-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.queue-header h1 {
  margin: 0;
  font-size: clamp(1.45rem, 3vw, 2rem);
}

.queue-table {
  overflow: auto;
  border: 1px solid var(--border-secondary-color);
  border-radius: 14px;
  background: var(--bg-primary-color);
}

table {
  width: 100%;
  border-collapse: collapse;
}

th,
td {
  padding: 10px clamp(8px, 1.4vw, 18px);
  text-align: start;
  border-bottom: 1px solid var(--border-secondary-color);
}

th {
  background: var(--bg-secondary-color);
  font-size: 0.8125rem;
  font-weight: 600;
}

tbody tr:last-child > td {
  border-bottom: 0;
}

.queue-row--open {
  background: color-mix(in srgb, var(--fg-accent-color) 7%, var(--bg-primary-color));
}

.word {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.languages,
.counts,
.version {
  white-space: nowrap;
}

.languages,
.vote-date {
  font-size: 0.875rem;
}

.counts,
.counts span {
  display: flex;
  align-items: center;
  gap: 6px;
}

.counts span,
.version {
  padding: 4px 8px;
  border-radius: 999px;
  font-size: 0.8125rem;
  font-weight: 600;
}

.counts span {
  background: color-mix(in srgb, currentColor 11%, transparent);
  font-variant-numeric: tabular-nums;
}

.votes-up,
.version--current {
  color: var(--fg-accent-color);
}

.votes-down {
  color: var(--fg-error-color, #b94346);
}

.version {
  display: inline-block;
  background: var(--bg-secondary-color);
}

.version--current {
  background: color-mix(in srgb, currentColor 11%, transparent);
}

.detail-cell {
  padding-block: 14px;
  background: var(--bg-secondary-color);
}

.empty {
  margin: 0;
  padding: 24px;
  border: 1px dashed var(--border-secondary-color);
  border-radius: 14px;
  text-align: center;
}
</style>
