<script setup lang="ts">
import type { ChipItem } from '@injurka/insight-book-ui-kit'
import type { AdminUserSortBy, UserLifecycleSegment, UserRow } from '~/03.domain/user'
import { Icon } from '@iconify/vue'
import {
  KitBadge,
  KitBtn,
  KitChipGroup,
  KitEmpty,
  KitError,
  KitInput,
  KitPageHeader,
  KitPagination,
  KitSelect,
  KitSkeleton,
  KitTable,
} from '@injurka/insight-book-ui-kit'
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useRepos } from '~/00.plugins/di'
import { useConfirm } from '~/01.shared/composables/use-confirm'
import { useListQuery } from '~/01.shared/composables/use-list-query'
import {
  formatDuration,
  formatRelativeTime,
  formatTokens,
  getSegmentMeta,
} from '~/03.domain/user'

type SegmentFilter = UserLifecycleSegment | 'all'

const query = useListQuery()
const { admin } = useRepos()
const { confirm } = useConfirm()
const route = useRoute()

const VALID_SEGMENTS = new Set<SegmentFilter>(['all', 'active', 'cooling', 'inactive', 'never_activated'])
const users = ref<UserRow[]>([])
const total = ref(0)
const page = ref(query.pageNumber())
const limit = 20
const search = ref(query.read('q'))
const segment = ref<SegmentFilter>(parseSegmentParam(route.query.segment))

const loading = ref(true)
const error = ref('')
const segmentPills: ChipItem<SegmentFilter>[] = [
  { value: 'all', label: 'Все' },
  { value: 'active', label: 'Активные' },
  { value: 'cooling', label: 'Остывающие' },
  { value: 'inactive', label: 'Неактивные' },
  { value: 'never_activated', label: 'Не активированы' },
]
const sortOptions: Array<{ value: AdminUserSortBy, label: string }> = [
  { value: 'lastActiveAt', label: 'По последней активности' },
  { value: 'activeSeconds', label: 'По времени на сайте' },
  { value: 'pagesRead', label: 'По прочитанным стр.' },
  { value: 'usedTokens', label: 'По расходу токенов' },
  { value: 'createdAt', label: 'По дате регистрации' },
]
const sortBy = ref<AdminUserSortBy>(sortOptions.find(s => s.value === query.read('sort'))?.value ?? 'lastActiveAt')
let searchTimer: ReturnType<typeof setTimeout>
let latest = 0

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / limit)))

watch(search, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    page.value = 1
    load()
  }, 300)
})
watch(sortBy, () => {
  page.value = 1
  load()
})

function parseSegmentParam(raw: unknown): SegmentFilter {
  if (typeof raw === 'string' && VALID_SEGMENTS.has(raw as SegmentFilter))
    return raw as SegmentFilter

  return 'all'
}
async function load() {
  const id = ++latest
  query.replace({ page: page.value > 1 ? page.value : undefined, q: search.value || undefined, sort: sortBy.value, segment: segment.value })
  loading.value = true
  error.value = ''

  try {
    const res = await admin.listUsers({
      page: page.value,
      limit,
      search: search.value || undefined,
      segment: segment.value,
      sortBy: sortBy.value,
      sortDir: 'desc',
    })

    if (id !== latest)
      return

    if (page.value > Math.max(1, Math.ceil(res.total / limit))) {
      page.value = Math.max(1, Math.ceil(res.total / limit))
      void load()

      return
    }

    users.value = res.data
    total.value = res.total
  }
  catch (e: unknown) {
    if (id === latest)
      error.value = (e as Error).message
  }
  finally {
    if (id === latest)
      loading.value = false
  }
}
async function handleDelete(user: UserRow) {
  const accepted = await confirm({
    title: 'Удаление пользователя',
    message: `Удалить пользователя «${user.username}»? Это действие необратимо.`,
    confirmLabel: 'Удалить',
    variant: 'danger',
  })

  if (!accepted)
    return

  try {
    await admin.deleteUser(user.id)
    await load()
  }
  catch (e: unknown) {
    error.value = (e as Error).message
  }
}
function selectSegment(next: SegmentFilter) {
  if (segment.value === next)
    return

  segment.value = next
  page.value = 1

  load()
}
function onPageChange(p: number) {
  page.value = p
  load()
}

onScopeDispose(() => clearTimeout(searchTimer))

onMounted(() => load())
</script>

<template>
  <div class="users-page">
    <KitPageHeader
      title="Пользователи"
      icon="mdi:account-group"
      :count="loading ? undefined : total"
    >
      <template #actions>
        <RouterLink to="/users/create" class="create-link">
          <KitBtn variant="primary">
            <Icon icon="mdi:plus" />
            <span>Создать</span>
          </KitBtn>
        </RouterLink>
      </template>
    </KitPageHeader>

    <div class="toolbar">
      <KitChipGroup
        :model-value="segment"
        :items="segmentPills"
        aria-label="Сегмент пользователей"
        @update:model-value="selectSegment"
      />

      <div class="controls">
        <KitInput
          v-model="search"
          icon="mdi:magnify"
          clearable
          placeholder="Поиск по имени или email..."
          class="search"
        />
        <div class="sort">
          <KitSelect v-model="sortBy" :options="sortOptions" aria-label="Сортировка" />
        </div>
      </div>
    </div>

    <KitError v-if="error" :message="error" />

    <KitTable v-if="loading || users.length" aria-label="Список пользователей" :busy="loading">
      <thead>
        <tr>
          <th>Пользователь</th>
          <th>Статус</th>
          <th>Последний визит</th>
          <th>Время на сайте</th>
          <th>Активность</th>
          <th>Подписка / Лимиты</th>
          <th class="th-actions">
            Действия
          </th>
        </tr>
      </thead>
      <tbody v-if="loading">
        <tr v-for="i in 6" :key="i">
          <td>
            <KitSkeleton width="150px" height="16px" />
          </td>
          <td>
            <KitSkeleton width="90px" height="22px" border-radius="6px" />
          </td>
          <td>
            <KitSkeleton width="90px" height="16px" />
          </td>
          <td>
            <KitSkeleton width="80px" height="16px" />
          </td>
          <td>
            <KitSkeleton width="140px" height="16px" />
          </td>
          <td>
            <KitSkeleton width="140px" height="16px" />
          </td>
          <td>
            <div class="actions">
              <KitSkeleton width="30px" height="30px" border-radius="6px" />
              <KitSkeleton width="30px" height="30px" border-radius="6px" />
            </div>
          </td>
        </tr>
      </tbody>
      <tbody v-else>
        <tr v-for="user in users" :key="user.id">
          <td>
            <div class="identity">
              <RouterLink :to="{ name: 'user-edit', params: { id: user.id }, query: route.query }" class="name-link">
                {{ user.username }}
              </RouterLink>
              <KitBadge v-if="user.role === 'admin'" variant="admin" size="sm">
                admin
              </KitBadge>
            </div>
            <div class="sub">
              #{{ user.id }} · {{ user.email || 'без email' }}
            </div>
          </td>
          <td>
            <KitBadge :variant="getSegmentMeta(user.segment).badgeVariant">
              {{ getSegmentMeta(user.segment).shortLabel }}
            </KitBadge>
          </td>
          <td>
            <div class="primary-cell">
              {{ formatRelativeTime(user.lastActiveAt) }}
            </div>
            <div class="sub">
              {{ user.activeDays }} акт. дн.
            </div>
          </td>
          <td>
            <div class="primary-cell">
              {{ formatDuration(user.totalActiveSeconds) }}
            </div>
            <div v-if="user.totalReadingSeconds > 0" class="sub">
              читалка: {{ formatDuration(user.totalReadingSeconds) }}
            </div>
          </td>
          <td class="muted small">
            {{ user.booksCount }} кн. · {{ user.pagesRead }} стр. · {{ user.wordsCount }} сл.
          </td>
          <td>
            <div class="sub-tier">
              <KitBadge :variant="user.subscriptionTier === 'free' ? 'free' : 'pro'">
                {{ user.subscriptionTier }}
              </KitBadge>
              <span class="sub">
                {{ formatTokens(user.usedTokens) }}/{{ formatTokens(user.tokenLimit) }}
              </span>
            </div>
          </td>
          <td>
            <div class="actions">
              <RouterLink :to="{ name: 'user-edit', params: { id: user.id }, query: route.query }" class="action-link">
                <KitBtn
                  variant="ghost"
                  size="sm"
                  icon
                  title="Профиль и аналитика"
                  aria-label="Профиль и аналитика"
                >
                  <Icon icon="mdi:chart-box-outline" />
                </KitBtn>
              </RouterLink>
              <KitBtn
                variant="ghost-danger"
                size="sm"
                icon
                title="Удалить"
                aria-label="Удалить"
                @click="handleDelete(user)"
              >
                <Icon icon="mdi:delete" />
              </KitBtn>
            </div>
          </td>
        </tr>
      </tbody>
    </KitTable>

    <KitEmpty
      v-if="!loading && !users.length && !error"
      icon="mdi:account-group-outline"
      title="Пользователи не найдены"
    />

    <KitPagination :page="page" :total-pages="totalPages" @update:page="onPageChange" />
  </div>
</template>

<style scoped>
.users-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.create-link {
  text-decoration: none;
}

.toolbar {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.controls {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.search {
  flex: 1 1 280px;
  max-width: 380px;
}

.sort {
  width: 240px;
}

.th-actions {
  width: 96px;
  text-align: right;
}

.identity {
  display: flex;
  align-items: center;
  gap: 8px;
}

.name-link {
  color: var(--fg-accent-color, #4b8266);
  text-decoration: none;
  font-weight: 600;
}

.name-link:hover {
  text-decoration: underline;
}

.primary-cell {
  font-weight: 500;
  color: var(--fg-primary-color, #4a443c);
}

.sub {
  font-size: 12px;
  color: var(--fg-secondary-color, #8e867b);
  margin-top: 2px;
}

.sub-tier {
  display: flex;
  align-items: center;
  gap: 8px;
}

.muted {
  color: var(--fg-secondary-color, #8e867b);
}

.small {
  font-size: 13px;
  white-space: nowrap;
}

.actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.action-link {
  text-decoration: none;
  display: inline-flex;
}
</style>
