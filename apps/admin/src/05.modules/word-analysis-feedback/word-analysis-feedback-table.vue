<script setup lang="ts">
import type { WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { Icon } from '@iconify/vue'
import { KitBadge, KitBtn, KitTable } from '@injurka/insight-book-ui-kit'

interface Props {
  selected?: string
  rows: WordAnalysisFeedbackQueue['data']
  loading: boolean
  showLastDownvote: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{ select: [row: WordAnalysisFeedbackQueue['data'][number] | undefined] }>()
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
const rowKey = (row: WordAnalysisFeedbackQueue['data'][number]) => `${row.cacheKey}:${row.revision}`
function lastActivity(row: WordAnalysisFeedbackQueue['data'][number]) {
  return (props.showLastDownvote && row.lastDownvoteAt) || row.lastVoteAt
}
</script>

<template>
  <KitTable aria-label="Таблица оценок" :busy="loading">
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
        <th scope="col" class="th-actions">
          Разбор
        </th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="row in rows"
        :key="rowKey(row)"
        :class="{ 'row-open': selected === rowKey(row) }"
      >
        <td class="word">
          {{ row.word }}
          <small class="row-meta">{{ row.language }} → {{ row.targetLanguage }}</small>
        </td>
        <td>
          <div class="counts" role="group" :aria-label="`Лайков: ${row.upvotes}, дизлайков: ${row.downvotes}`">
            <KitBadge variant="success" pill>
              <Icon icon="mdi:thumb-up-outline" aria-hidden="true" />
              {{ row.upvotes }}
            </KitBadge>
            <KitBadge variant="danger" pill>
              <Icon icon="mdi:thumb-down-outline" aria-hidden="true" />
              {{ row.downvotes }}
            </KitBadge>
          </div>
        </td>
        <td class="vote-date">
          <time :datetime="lastActivity(row)">{{ date.format(new Date(lastActivity(row))) }}</time>
          <div class="row-status">
            <KitBadge :variant="row.current ? 'accent' : 'neutral'" size="sm">
              {{ row.current ? 'Текущая' : 'Из истории' }}
            </KitBadge>
          </div>
        </td>
        <td class="td-actions">
          <KitBtn
            :variant="selected === rowKey(row) ? 'secondary' : 'outline'"
            size="sm"
            :aria-expanded="selected === rowKey(row)"
            @click="emit('select', selected === rowKey(row) ? undefined : row)"
          >
            {{ selected === rowKey(row) ? 'Свернуть' : 'Открыть' }}
          </KitBtn>
        </td>
      </tr>
    </tbody>
  </KitTable>
</template>

<style scoped>
.row-open :deep(td),
.row-open td {
  background: var(--bg-accent-color, #e3eae6);
}

.th-actions,
.td-actions {
  text-align: right;
  width: 120px;
}

.word {
  max-width: 20rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.row-meta {
  display: block;
  margin-top: 3px;
  color: var(--fg-secondary-color, #8e867b);
  font-size: 12px;
  font-weight: 400;
  white-space: nowrap;
}

.vote-date {
  font-size: 13px;
}

.row-status {
  margin-top: 4px;
}

.counts {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
