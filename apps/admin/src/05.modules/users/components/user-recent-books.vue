<script setup lang="ts">
import type { UserRecentBook } from '~/01.shared/types/models'
import { KitBadge, KitEmpty, KitPanel } from '@injurka/insight-book-ui-kit'
import { formatDuration, formatRelativeTime, usagePercent } from '~/03.domain/user'

interface Props {
  books: UserRecentBook[]
}

defineProps<Props>()
</script>

<template>
  <KitPanel title="Последние книги" icon="mdi:book-open-page-variant-outline">
    <ul v-if="books.length" class="books">
      <li v-for="book in books" :key="book.bookId" class="book">
        <div class="book-top">
          <span class="book-title" :title="book.title">{{ book.title }}</span>
          <div class="badges">
            <KitBadge
              v-if="book.isPublic !== undefined"
              :variant="book.isPublic ? 'info' : 'neutral'"
              size="sm"
            >
              {{ book.isPublic ? 'Каталог' : 'Своя' }}
            </KitBadge>
            <KitBadge variant="neutral" size="sm">
              {{ book.language.toUpperCase() }}
            </KitBadge>
          </div>
        </div>
        <div class="bar">
          <div class="bar-fill" :style="{ width: `${usagePercent(book.currentPage, book.totalPages)}%` }" />
        </div>
        <div class="meta">
          <span class="stats">
            Стр. {{ book.currentPage }} / {{ book.totalPages || '?' }}
            ({{ usagePercent(book.currentPage, book.totalPages) }}%)
            <template v-if="book.readingSeconds && book.readingSeconds >= 60">
              · {{ formatDuration(book.readingSeconds) }}
            </template>
            <template v-if="book.wordsCount">
              · {{ book.wordsCount }} сл.
            </template>
            <template v-if="book.highlightsCount">
              · {{ book.highlightsCount }} зам.
            </template>
          </span>
          <span class="updated">{{ formatRelativeTime(book.updatedAt) }}</span>
        </div>
      </li>
    </ul>
    <KitEmpty
      v-else
      compact
      icon="mdi:book-outline"
      title="Пользователь ещё не открывал книги"
    />
  </KitPanel>
</template>

<style scoped>
.books {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.book {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.book-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.book-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.bar {
  height: 6px;
  border-radius: 999px;
  background: var(--bg-primary-color, #f3efe9);
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--fg-accent-color, #4b8266);
}

.meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: var(--fg-secondary-color, #8e867b);
  font-variant-numeric: tabular-nums;
}

.stats {
  min-width: 0;
}

.updated {
  flex-shrink: 0;
}
</style>
