<script setup lang="ts">
import type { ChipItem } from '@injurka/insight-book-ui-kit'
import type { AdminUserEventsResponse, ProductEventCategory, ProductEventFeedItem } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitChipGroup, KitEmpty, KitError, KitPagination, KitPanel, KitSkeleton } from '@injurka/insight-book-ui-kit'
import { computed, onMounted, ref, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { EVENT_CATEGORY_META, formatEventMetaTags, formatRelativeTime, parseServerDate } from '~/03.domain/user'

interface Props {
  userId: number
}
type CategoryFilter = ProductEventCategory | 'all'

const props = defineProps<Props>()

const { admin } = useRepos()

const items = ref<ProductEventFeedItem[]>([])
const topEvents = ref<AdminUserEventsResponse['topEvents']>([])
const total = ref(0)
const page = ref(1)
const limit = 25
const category = ref<CategoryFilter>('all')
const activeEvent = ref<string>('all')
const loading = ref(true)
const error = ref('')
const categoryPills: ChipItem<CategoryFilter>[] = [
  { value: 'all', label: 'Все' },
  { value: 'reader', label: 'Читалка' },
  { value: 'ai', label: 'AI' },
  { value: 'learning', label: 'Словарь и SRS' },
  { value: 'library', label: 'Библиотека' },
  { value: 'auth', label: 'Аккаунт' },
]

const topEventChips = computed<ChipItem<string>[]>(() =>
  topEvents.value.map(ev => ({
    value: ev.event,
    label: ev.label,
    icon: EVENT_CATEGORY_META[ev.category].icon,
    iconColor: EVENT_CATEGORY_META[ev.category].color,
    count: ev.count,
  })))

const activeCategoryChip = computed<CategoryFilter | null>(() => (activeEvent.value === 'all' ? category.value : null))
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / limit)))

watch(() => props.userId, () => {
  page.value = 1
  category.value = 'all'
  activeEvent.value = 'all'
  load()
})

function formatExactTime(iso: string): string {
  return parseServerDate(iso)?.toLocaleString('ru-RU') ?? iso
}
async function load() {
  loading.value = true
  error.value = ''

  try {
    const res = await admin.getUserEvents(props.userId, {
      page: page.value,
      limit,
      category: category.value,
      event: activeEvent.value !== 'all' ? activeEvent.value : undefined,
    })
    items.value = res.data
    topEvents.value = res.topEvents
    total.value = res.total
  }
  catch (e: unknown) {
    error.value = (e as Error).message || 'Не удалось загрузить события пользователя'
  }
  finally {
    loading.value = false
  }
}
function selectCategory(next: CategoryFilter) {
  category.value = next
  activeEvent.value = 'all'
  page.value = 1
  load()
}
function selectTopEvent(eventName: string) {
  activeEvent.value = eventName
  category.value = 'all'
  page.value = 1
  load()
}
function onPageChange(p: number) {
  page.value = p
  load()
}

onMounted(() => load())
</script>

<template>
  <div class="wrap">
    <KitError v-if="error" :message="error" />

    <KitPanel
      v-if="topEvents.length"
      title="Частые действия пользователя"
      icon="mdi:star-shooting-outline"
    >
      <template #meta>
        Кликните для фильтрации хронологии
      </template>

      <KitChipGroup
        :model-value="activeEvent"
        :items="topEventChips"
        surface="inset"
        toggleable
        empty-value="all"
        aria-label="Частые события пользователя"
        @update:model-value="selectTopEvent"
      />
    </KitPanel>

    <KitPanel title="Хронология событий" icon="mdi:timeline-text-outline">
      <template #meta>
        {{ total.toLocaleString('ru-RU') }} записей (за последние 90 дн.)
      </template>

      <div class="pills">
        <KitChipGroup
          :model-value="activeCategoryChip"
          :items="categoryPills"
          surface="inset"
          aria-label="Категория событий"
          @update:model-value="selectCategory"
        />
      </div>

      <div v-if="loading" class="skeletons">
        <KitSkeleton
          v-for="i in 6"
          :key="i"
          height="44px"
          border-radius="6px"
        />
      </div>

      <ol v-else-if="items.length" class="timeline">
        <li v-for="item in items" :key="item.id" class="row">
          <span
            class="dot"
            :style="{
              backgroundColor: EVENT_CATEGORY_META[item.category].bgColor,
              color: EVENT_CATEGORY_META[item.category].color,
            }"
          >
            <Icon :icon="EVENT_CATEGORY_META[item.category].icon" />
          </span>

          <div class="content">
            <div class="head">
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

          <div class="time">
            <div class="rel">
              {{ formatRelativeTime(item.createdAt) }}
            </div>
            <div class="exact">
              {{ formatExactTime(item.createdAt) }}
            </div>
          </div>
        </li>
      </ol>

      <KitEmpty
        v-else
        compact
        icon="mdi:timeline-text-outline"
        title="Для этого пользователя пока нет записанных событий по выбранному фильтру"
      />

      <KitPagination
        v-if="totalPages > 1"
        :page="page"
        :total-pages="totalPages"
        @update:page="onPageChange"
      />
    </KitPanel>
  </div>
</template>

<style scoped>
.wrap {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.pills {
  margin-bottom: 12px;
}

.skeletons {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.timeline {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 6px;
  border-bottom: 1px solid var(--border-secondary-color, #d9d1c7);
}

.row:last-child {
  border-bottom: none;
}

.dot {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 17px;
  flex-shrink: 0;
}

.content {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
}

.label {
  font-size: 13.5px;
  font-weight: 600;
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
  text-align: right;
  flex-shrink: 0;
}

.rel {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--fg-primary-color, #4a443c);
}

.exact {
  font-size: 11px;
  color: var(--fg-secondary-color, #8e867b);
}
</style>
