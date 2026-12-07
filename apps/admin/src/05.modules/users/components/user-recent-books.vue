<script setup lang="ts">
import type { UserRecentBook } from '~/01.shared/types/models'
import { KitBadge, KitEmpty, KitPanel } from '@injurka/insight-book-ui-kit'
import { formatRelativeTime, usagePercent } from '~/03.domain/user'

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
          <KitBadge variant="neutral" size="sm">
            {{ book.language.toUpperCase() }}
          </KitBadge>
        </div>
        <div class="bar">
          <div class="bar-fill" :style="{ width: `${usagePercent(book.currentPage, book.totalPages)}%` }" />
        </div>
        <div class="meta">
          <span>
            Стр. {{ book.currentPage }} / {{ book.totalPages || '?' }}
            ({{ usagePercent(book.currentPage, book.totalPages) }}%)
          </span>
          <span>{{ formatRelativeTime(book.updatedAt) }}</span>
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
}
</style>
