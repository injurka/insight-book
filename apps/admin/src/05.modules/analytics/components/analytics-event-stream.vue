<script setup lang="ts">
import type { ChipItem } from '@injurka/insight-book-ui-kit'
import type { ProductEventCatalogItem, ProductEventCategory, ProductEventFeedItem } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitChipGroup, KitEmpty, KitError, KitPagination, KitPanel, KitSelect, KitSkeleton } from '@injurka/insight-book-ui-kit'
import { computed, onMounted, ref, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useListQuery } from '~/01.shared/composables/use-list-query'
import { EVENT_CATEGORY_META, formatEventMetaTags, formatRelativeTime } from '~/03.domain/user'

interface Props {
  periodDays: number
  catalog: ProductEventCatalogItem[]
  selectedEventFilter?: string
}
type CategoryFilter = ProductEventCategory | 'all'

const props = withDefaults(defineProps<Props>(), {
  selectedEventFilter: 'all',
})

const emit = defineEmits<{ filter: [event: string] }>()
const { admin } = useRepos()
const query = useListQuery()

const items = ref<ProductEventFeedItem[]>([])
const total = ref(0)
const page = ref(query.pageNumber())
const error = ref('')
let latest = 0
const limit = 25
const category = ref<CategoryFilter>('all')
const eventFilter = ref<string>(props.selectedEventFilter || 'all')
const loading = ref(true)
const categoryPills: ChipItem<CategoryFilter>[] = [
  { value: 'all', label: 'Все' },
  { value: 'reader', label: 'Читалка' },
  { value: 'ai', label: 'AI' },
  { value: 'learning', label: 'Словарь и SRS' },
  { value: 'library', label: 'Библиотека' },
  { value: 'auth', label: 'Аккаунт' },
]

const activeCategoryChip = computed<CategoryFilter | null>(() => (eventFilter.value === 'all' ? category.value : null))
const eventOptions = computed(() => [
  { value: 'all', label: 'Все события' },
  ...props.catalog.map(c => ({ value: c.name, label: c.label })),
])
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / limit)))

watch(() => props.periodDays, () => {
  page.value = 1
  load()
})
watch(() => props.selectedEventFilter, (val) => {
  if (val && val !== eventFilter.value) {
    eventFilter.value = val
    category.value = 'all'
    page.value = 1
    load()
  }
})

async function load() {
  const id = ++latest
  emit('filter', eventFilter.value)
  query.merge({
    view: 'events',
    days: props.periodDays,
    page: page.value,
    category: category.value,
    event: eventFilter.value,
  })
  loading.value = true
  error.value = ''

  try {
    const res = await admin.listAnalyticsEvents({
      page: page.value,
      limit,
      days: props.periodDays,
      category: category.value,
      event: eventFilter.value !== 'all' ? eventFilter.value : undefined,
    })

    if (id !== latest)
      return

    items.value = res.data
    total.value = res.total
  }
  catch {
    if (id === latest)
      error.value = 'Не удалось загрузить ленту событий'
  }
  finally {
    if (id === latest)
      loading.value = false
  }
}
function selectCategory(next: CategoryFilter) {
  category.value = next
  eventFilter.value = 'all'
  page.value = 1
  load()
}
function onEventChange(val: string) {
  eventFilter.value = val

  if (val !== 'all')
    category.value = 'all'

  page.value = 1
  load()
}
function onPageChange(p: number) {
  page.value = p
  load()
}

category.value = categoryPills.find(c => c.value === query.read('category'))?.value ?? 'all'

onMounted(() => load())
</script>

<template>
  <KitPanel title="Живая лента событий" icon="mdi:timeline-text-outline">
    <template #meta>
      Всего по фильтру: {{ total.toLocaleString('ru-RU') }}
    </template>

    <div class="filters">
      <KitChipGroup
        :model-value="activeCategoryChip"
        :items="categoryPills"
        surface="inset"
        aria-label="Категория событий"
        @update:model-value="selectCategory"
      />

      <div class="event-select">
        <KitSelect
          :model-value="eventFilter"
          :options="eventOptions"
          aria-label="Фильтр по событию"
          @update:model-value="onEventChange"
        />
      </div>
    </div>

    <KitError v-if="error" :message="error" />
    <div v-else-if="loading" class="skeletons">
      <KitSkeleton
        v-for="i in 6"
        :key="i"
        height="42px"
        border-radius="6px"
      />
    </div>

    <ul v-else-if="items.length" class="feed">
      <li v-for="item in items" :key="item.id" class="item">
        <span
          class="item-icon"
          :style="{
            backgroundColor: EVENT_CATEGORY_META[item.category].bgColor,
            color: EVENT_CATEGORY_META[item.category].color,
          }"
        >
          <Icon :icon="EVENT_CATEGORY_META[item.category].icon" />
        </span>

        <div class="item-body">
          <div class="item-main">
            <RouterLink :to="`/users/${item.userId}?tab=events`" class="user-link">
              {{ item.username }}
            </RouterLink>
            <span class="label">{{ item.label }}</span>
            <code class="code">{{ item.event }}</code>
          </div>

          <div v-if="formatEventMetaTags(item.meta).length" class="tags">
            <span
              v-for="(tag, idx) in formatEventMetaTags(item.meta)"
              :key="idx"
              class="tag"
            >
              {{ tag }}
            </span>
          </div>
        </div>

        <span class="time" :title="item.createdAt">
          {{ formatRelativeTime(item.createdAt) }}
        </span>
      </li>
    </ul>

    <KitEmpty
      v-else
      compact
      icon="mdi:timeline-text-outline"
      title="События по выбранному фильтру не найдены"
    />

    <KitPagination
      v-if="totalPages > 1"
      :page="page"
      :total-pages="totalPages"
      @update:page="onPageChange"
    />
  </KitPanel>
</template>

<style scoped>
.filters {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.event-select {
  width: 250px;
}

.skeletons {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.feed {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 6px;
  border-bottom: 1px solid var(--border-secondary-color, #d9d1c7);
}

.item:last-child {
  border-bottom: none;
}

.item-icon {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 17px;
  flex-shrink: 0;
}

.item-body {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.item-main {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
}

.user-link {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--fg-accent-color, #4b8266);
  text-decoration: none;
}

.user-link:hover {
  text-decoration: underline;
}

.label {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--fg-primary-color, #4a443c);
}

.code {
  font-size: 11px;
  color: var(--fg-secondary-color, #8e867b);
  background: var(--bg-primary-color, #f3efe9);
  padding: 1px 6px;
  border-radius: 4px;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.tag {
  font-size: 11.5px;
  color: var(--fg-secondary-color, #8e867b);
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  padding: 1px 7px;
  border-radius: 999px;
}

.time {
  font-size: 12px;
  color: var(--fg-secondary-color, #8e867b);
  white-space: nowrap;
  flex-shrink: 0;
}
</style>
