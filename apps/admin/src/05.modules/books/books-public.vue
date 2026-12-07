<script setup lang="ts">
import type { PublicBook } from '~/03.domain/book'
import { Icon } from '@iconify/vue'
import {
  KitAlert,
  KitBadge,
  KitBtn,
  KitEmpty,
  KitError,
  KitInput,
  KitPageHeader,
  KitPagination,
  KitSkeleton,
  KitTable,
} from '@injurka/insight-book-ui-kit'
import { computed, onMounted, ref, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useConfirm } from '~/01.shared/composables/use-confirm'
import { resolveMediaUrl } from '~/01.shared/lib/api'

const { admin } = useRepos()
const { confirm } = useConfirm()

const books = ref<PublicBook[]>([])
const total = ref(0)
const page = ref(1)
const limit = 20
const search = ref('')
const loading = ref(true)
const error = ref('')
const actionMsg = ref('')
const deletingId = ref<number | null>(null)
const updatingId = ref<number | null>(null)
const failedCovers = ref<Set<number>>(new Set())
let searchTimer: ReturnType<typeof setTimeout>

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / limit)))

watch(search, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    page.value = 1
    load()
  }, 300)
})

function getBookCoverSrc(book: PublicBook): string | null {
  if (failedCovers.value.has(book.id))
    return null

  return resolveMediaUrl(book.coverUrl)
}
function markCoverFailed(bookId: number) {
  const next = new Set(failedCovers.value)
  next.add(bookId)
  failedCovers.value = next
}
async function load() {
  loading.value = true
  error.value = ''
  failedCovers.value = new Set()

  try {
    const res = await admin.listPublicBooks({ page: page.value, limit, search: search.value.trim() || undefined })
    books.value = res.data
    total.value = res.total
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
  finally {
    loading.value = false
  }
}
async function handleUnpublish(book: PublicBook) {
  const accepted = await confirm({
    title: 'Снятие книги с публикации',
    message: `Снять книгу «${book.title}» (ID: ${book.id}) с публикации? Книга останется у владельца, но перестанет быть публичной.`,
    confirmLabel: 'Снять с публикации',
  })

  if (!accepted)
    return

  updatingId.value = book.id
  actionMsg.value = ''

  try {
    await admin.setBookStatus(book.id, 'rejected')
    actionMsg.value = `Книга «${book.title}» успешно снята с публикации`
    await load()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
  finally {
    updatingId.value = null
  }
}
async function handleDelete(book: PublicBook) {
  const accepted = await confirm({
    title: 'Удаление публичной книги',
    message: `Вы действительно хотите удалить публичную книгу «${book.title}» (ID: ${book.id})? Это действие необратимо и удалит все связанные файлы.`,
    confirmLabel: 'Удалить',
    variant: 'danger',
  })

  if (!accepted)
    return

  deletingId.value = book.id
  actionMsg.value = ''

  try {
    await admin.deleteBook(book.id)
    actionMsg.value = `Книга «${book.title}» успешно удалена`

    if (books.value.length === 1 && page.value > 1) {
      page.value--
    }

    await load()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
  finally {
    deletingId.value = null
  }
}
function onPageChange(p: number) {
  page.value = p
  load()
}
function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

onMounted(() => load())
</script>

<template>
  <div class="public-books">
    <KitPageHeader
      title="Публичные книги"
      icon="mdi:book-multiple"
      :count="loading ? undefined : total"
    />

    <div class="toolbar">
      <KitInput
        v-model="search"
        icon="mdi:magnify"
        clearable
        placeholder="Поиск по названию или автору..."
        class="search"
      />
    </div>

    <KitError v-if="error" :message="error" />
    <KitAlert
      v-if="actionMsg"
      variant="success"
      :message="actionMsg"
      closable
      @close="actionMsg = ''"
    />

    <KitTable v-if="loading || books.length" aria-label="Публичные книги" :busy="loading">
      <thead>
        <tr>
          <th class="th-id">
            ID
          </th>
          <th>Название</th>
          <th>Автор</th>
          <th>Язык</th>
          <th>Тип</th>
          <th>Страниц</th>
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
          <td><KitSkeleton width="180px" height="16px" /></td>
          <td><KitSkeleton width="120px" height="16px" /></td>
          <td><KitSkeleton width="35px" height="16px" /></td>
          <td><KitSkeleton width="50px" height="16px" /></td>
          <td><KitSkeleton width="45px" height="16px" /></td>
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
          <td>
            <div class="title-cell">
              <div class="cover-wrapper">
                <img
                  v-if="getBookCoverSrc(book)"
                  :src="getBookCoverSrc(book)!"
                  :alt="book.title"
                  class="cover"
                  loading="lazy"
                  @error="markCoverFailed(book.id)"
                >
                <div v-else class="cover-placeholder">
                  <Icon icon="mdi:book-outline" />
                </div>
              </div>
              <span class="book-title">{{ book.title }}</span>
            </div>
          </td>
          <td class="muted">
            {{ book.author || '—' }}
          </td>
          <td>
            <KitBadge variant="default" size="sm">
              {{ book.language.toUpperCase() }}
            </KitBadge>
          </td>
          <td>
            <KitBadge variant="mono" size="sm">
              {{ book.type.toUpperCase() }}
            </KitBadge>
          </td>
          <td>
            {{ book.totalPages || '—' }}
          </td>
          <td class="muted">
            {{ book.user?.username || '—' }}
          </td>
          <td class="muted small">
            {{ formatDate(book.createdAt) }}
          </td>
          <td>
            <div class="actions">
              <KitBtn
                variant="ghost"
                size="sm"
                icon
                title="Снять с публикации"
                aria-label="Снять с публикации"
                :loading="updatingId === book.id"
                @click="handleUnpublish(book)"
              >
                <Icon icon="mdi:eye-off-outline" />
              </KitBtn>
              <KitBtn
                variant="ghost-danger"
                size="sm"
                icon
                title="Удалить книгу"
                aria-label="Удалить книгу"
                :loading="deletingId === book.id"
                @click="handleDelete(book)"
              >
                <Icon icon="mdi:delete-outline" />
              </KitBtn>
            </div>
          </td>
        </tr>
      </tbody>
    </KitTable>

    <KitPagination
      v-if="!loading && totalPages > 1"
      :page="page"
      :total-pages="totalPages"
      @update:page="onPageChange"
    />

    <KitEmpty
      v-if="!loading && !books.length && !error"
      icon="mdi:book-multiple"
      :title="search ? 'Ничего не найдено по запросу' : 'Публичные книги отсутствуют'"
    />
  </div>
</template>

<style scoped>
.public-books {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
}

.search {
  max-width: 400px;
}

.th-id {
  width: 56px;
}

.th-actions {
  width: 100px;
  text-align: right;
}

.title-cell {
  display: flex;
  align-items: center;
  gap: 12px;
}

.cover-wrapper {
  width: 32px;
  height: 44px;
  border-radius: 4px;
  overflow: hidden;
  background: var(--bg-tertiary-color, #e0d8cc);
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cover {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cover-placeholder {
  color: var(--fg-secondary-color, #8e867b);
  font-size: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.book-title {
  font-weight: 500;
  color: var(--fg-primary-color, #4a443c);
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
