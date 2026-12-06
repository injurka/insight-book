<script setup lang="ts">
import type { WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { Icon } from '@iconify/vue'
import { KitBtn } from '@injurka/insight-book-ui-kit'
import WordAnalysisFeedbackDetail from './word-analysis-feedback-detail.vue'

interface Props {
  rows: WordAnalysisFeedbackQueue['data']
  loading: boolean
  showLastDownvote: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{ refresh: [] }>()
const selected = defineModel<string>('selected')
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
const rowKey = (row: WordAnalysisFeedbackQueue['data'][number]) => `${row.cacheKey}:${row.revision}`
function lastActivity(row: WordAnalysisFeedbackQueue['data'][number]) {
  return (props.showLastDownvote && row.lastDownvoteAt) || row.lastVoteAt
}
</script>

<template>
  <div
    class="queue-table"
    role="region"
    aria-label="Таблица оценок"
    :aria-busy="loading"
    tabindex="0"
  >
    <table>
      <thead>
        <tr>
          <th scope="col">
            Слово
          </th>
          <th scope="col">
            Оценки
          </th>
          <th scope="col">
            {{ showLastDownvote ? 'Последний дизлайк' : 'Последняя оценка' }}
          </th>
          <th scope="col">
            Разбор
          </th>
        </tr>
      </thead>
      <tbody>
        <template v-for="row in rows" :key="rowKey(row)">
          <tr class="queue-row" :class="{ 'queue-row--open': selected === rowKey(row) }">
            <td class="word">
              {{ row.word }}
              <small class="row-meta">{{ row.language }} → {{ row.targetLanguage }}</small>
            </td>
            <td>
              <div class="counts" role="group" :aria-label="`Лайков: ${row.upvotes}, дизлайков: ${row.downvotes}`">
                <span class="votes-up"><Icon icon="mdi:thumb-up-outline" aria-hidden="true" /> {{ row.upvotes }}</span>
                <span class="votes-down"><Icon icon="mdi:thumb-down-outline" aria-hidden="true" /> {{ row.downvotes }}</span>
              </div>
            </td>
            <td class="vote-date">
              <time :datetime="lastActivity(row)">{{ date.format(new Date(lastActivity(row))) }}</time>
              <small class="row-meta" :class="{ 'row-meta--current': row.current }">{{ row.current ? 'Текущая' : 'Из истории' }}</small>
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
            <td colspan="4" class="detail-cell">
              <WordAnalysisFeedbackDetail :report="row" @refresh="emit('refresh')" />
            </td>
          </tr>
        </template>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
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
  vertical-align: middle;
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
  max-width: 20rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.row-meta {
  display: block;
  margin-top: 3px;
  color: var(--fg-secondary-color);
  font-size: 0.75rem;
  font-weight: 400;
  white-space: nowrap;
}

.vote-date {
  font-size: 0.8125rem;
}

.counts,
.counts span {
  display: flex;
  align-items: center;
  gap: 6px;
}

.counts span {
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
.row-meta--current {
  color: var(--fg-accent-color);
}

.votes-down {
  color: var(--fg-error-color, #b94346);
}

.detail-cell {
  padding-block: 14px;
  background: var(--bg-secondary-color);
}

@media (max-width: 560px) {
  .counts {
    flex-direction: column;
    align-items: flex-start;
  }

  th,
  td {
    padding-inline: 8px;
  }
}
</style>
