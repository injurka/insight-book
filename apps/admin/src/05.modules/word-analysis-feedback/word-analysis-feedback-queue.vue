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
    <header>
      <h1>Оценки разборов</h1>
      <KitBtn variant="ghost" :disabled="loading" @click="load">
        Обновить список
      </KitBtn>
    </header>

    <KitError v-if="error" :message="error" />
    <p v-if="!queue && loading" role="status">
      Загружаем оценки…
    </p>
    <p v-else-if="queue && queue.total === 0" role="status">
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
            <tr>
              <td class="word">
                {{ row.word }}
              </td>
              <td class="languages">
                {{ row.language }} → {{ row.targetLanguage }}
              </td>
              <td>
                <div class="counts" :aria-label="`Лайков: ${row.upvotes}, дизлайков: ${row.downvotes}`">
                  <span><Icon icon="mdi:thumb-up-outline" aria-hidden="true" /> {{ row.upvotes }}</span>
                  <span><Icon icon="mdi:thumb-down-outline" aria-hidden="true" /> {{ row.downvotes }}</span>
                </div>
              </td>
              <td>{{ date.format(new Date(row.lastDownvoteAt)) }}</td>
              <td>{{ row.current ? 'Текущая' : 'Из истории' }}</td>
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
              <td colspan="6">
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
  gap: 16px;
}

.queue header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.queue-table {
  overflow: auto;
  border: 1px solid var(--border-secondary-color);
  border-radius: 12px;
}

table {
  width: 100%;
  border-collapse: collapse;
}

th,
td {
  padding: 10px 12px;
  text-align: start;
  border-bottom: 1px solid var(--border-secondary-color);
}

th {
  background: var(--bg-secondary-color);
}

.word {
  font-weight: 600;
}

.languages,
.counts {
  white-space: nowrap;
}

.counts,
.counts span {
  display: flex;
  align-items: center;
  gap: 6px;
}
</style>
