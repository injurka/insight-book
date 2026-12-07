<script setup lang="ts">
import type { PendingBook } from '~/03.domain/book'
import { Icon } from '@iconify/vue'
import {
  KitAlert,
  KitBadge,
  KitBtn,
  KitEmpty,
  KitError,
  KitPageHeader,
  KitSkeleton,
  KitTable,
} from '@injurka/insight-book-ui-kit'
import { onMounted, ref } from 'vue'
import { useRepos } from '~/00.plugins/di'

const { admin } = useRepos()

const books = ref<PendingBook[]>([])
const loading = ref(true)
const error = ref('')
const actionMsg = ref('')

async function load() {
  loading.value = true

  try {
    books.value = await admin.pendingBooks()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
  finally {
    loading.value = false
  }
}

async function handleAction(bookId: number, status: 'approved' | 'rejected') {
  actionMsg.value = ''

  try {
    await admin.setBookStatus(bookId, status)
    actionMsg.value = `Книга ${status === 'approved' ? 'одобрена' : 'отклонена'}`
    await load()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
}

onMounted(() => load())
</script>

<template>
  <div class="moderation">
    <KitPageHeader
      title="Книги на модерацию"
      icon="mdi:book-open-variant"
      :count="loading ? undefined : books.length"
    />

    <KitError v-if="error" :message="error" />
    <KitAlert
      v-if="actionMsg"
      variant="success"
      :message="actionMsg"
      closable
      @close="actionMsg = ''"
    />

    <KitTable v-if="loading || books.length" aria-label="Книги на модерации" :busy="loading">
      <thead>
        <tr>
          <th>ID</th>
          <th>Название</th>
          <th>Автор</th>
          <th>Язык</th>
          <th>Загрузил</th>
          <th>Дата</th>
          <th class="th-actions">
            Действия
          </th>
        </tr>
      </thead>
      <tbody v-if="loading">
        <tr v-for="i in 5" :key="i">
          <td><KitSkeleton width="30px" height="16px" /></td>
          <td><KitSkeleton width="160px" height="16px" /></td>
          <td><KitSkeleton width="120px" height="16px" /></td>
          <td><KitSkeleton width="35px" height="16px" /></td>
          <td><KitSkeleton width="90px" height="16px" /></td>
          <td><KitSkeleton width="75px" height="16px" /></td>
          <td>
            <div class="actions">
              <KitSkeleton width="30px" height="30px" border-radius="6px" />
              <KitSkeleton width="30px" height="30px" border-radius="6px" />
            </div>
          </td>
        </tr>
      </tbody>
      <tbody v-else>
        <tr v-for="book in books" :key="book.id">
          <td>{{ book.id }}</td>
          <td class="bold">
            {{ book.title }}
          </td>
          <td class="muted">
            {{ book.author || '—' }}
          </td>
          <td>
            <KitBadge variant="default" size="sm">
              {{ book.language.toUpperCase() }}
            </KitBadge>
          </td>
          <td class="muted">
            {{ book.user?.username || '—' }}
          </td>
          <td class="muted small">
            {{ new Date(book.createdAt).toLocaleDateString('ru-RU') }}
          </td>
          <td>
            <div class="actions">
              <KitBtn
                variant="ghost-success"
                size="sm"
                icon
                title="Одобрить"
                aria-label="Одобрить"
                @click="handleAction(book.id, 'approved')"
              >
                <Icon icon="mdi:thumb-up" />
              </KitBtn>
              <KitBtn
                variant="ghost-danger"
                size="sm"
                icon
                title="Отклонить"
                aria-label="Отклонить"
                @click="handleAction(book.id, 'rejected')"
              >
                <Icon icon="mdi:thumb-down" />
              </KitBtn>
            </div>
          </td>
        </tr>
      </tbody>
    </KitTable>

    <KitEmpty
      v-if="!loading && !books.length && !error"
      icon="mdi:book-open-variant"
      title="Нет книг на модерации"
    />
  </div>
</template>

<style scoped>
.moderation {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.th-actions {
  width: 100px;
  text-align: right;
}

.bold {
  font-weight: 500;
}

.muted {
  color: var(--fg-secondary-color, #8e867b);
}

.small {
  font-size: 13px;
}

.actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}
</style>
