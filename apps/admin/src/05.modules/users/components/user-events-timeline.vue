<script setup lang="ts">
import type { ChipItem, TabItem } from '@injurka/insight-book-ui-kit'
import type { AdminUserEventsResponse, ProductEventCategory, ProductEventFeedItem } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import {
  KitBadge,
  KitBtn,
  KitChipGroup,
  KitEmpty,
  KitError,
  KitPagination,
  KitPanel,
  KitSkeleton,
  KitTabs,
} from '@injurka/insight-book-ui-kit'
import { computed, onMounted, ref, watch } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useListQuery } from '~/01.shared/composables/use-list-query'
import { EVENT_CATEGORY_META, formatDuration, formatRelativeTime, parseServerDate } from '~/03.domain/user'
import { formatTimeShort, formatTimeWithSeconds, groupUserEvents } from '../lib/group-user-events'

interface Props {
  userId: number
  selectedDate?: string | null
}
type CategoryFilter = ProductEventCategory | 'all'
type PeriodDays = 1 | 7 | 30 | 90

const props = defineProps<Props>()
const emit = defineEmits<{
  clearDate: []
}>()

const { admin } = useRepos()
const query = useListQuery()

const items = ref<ProductEventFeedItem[]>([])
const topEvents = ref<AdminUserEventsResponse['topEvents']>([])
const categoryCounts = ref<AdminUserEventsResponse['categoryCounts'] | null>(null)
const expandedBursts = ref<Record<string, boolean>>({})
const total = ref(0)
let latest = 0
const page = ref(query.pageNumber('eventPage'))
const limit = 40
const activeEvent = ref(query.read('event') || 'all')
const loading = ref(true)
const error = ref('')
const periodTabs: TabItem<PeriodDays>[] = [
  { value: 1, label: 'Сегодня' },
  { value: 7, label: '7 дн.' },
  { value: 30, label: '30 дн.' },
  { value: 90, label: '90 дн.' },
]
const categoryDefs: Array<{ value: CategoryFilter, label: string }> = [
  { value: 'all', label: 'Все' },
  { value: 'reader', label: 'Читалка' },
  { value: 'ai', label: 'AI' },
  { value: 'learning', label: 'Словарь и SRS' },
  { value: 'library', label: 'Библиотека' },
  { value: 'auth', label: 'Аккаунт' },
]
const periodDays = ref<PeriodDays>(periodTabs.find(t => t.value === Number(query.read('days')))?.value ?? 90)
const category = ref<CategoryFilter>(categoryDefs.find(c => c.value === query.read('category'))?.value ?? 'all')

const categoryPills = computed<ChipItem<CategoryFilter>[]>(() =>
  categoryDefs.map(item => ({
    value: item.value,
    label: item.label,
    count: categoryCounts.value ? categoryCounts.value[item.value] : undefined,
  })))
const topEventChips = computed<ChipItem<string>[]>(() =>
  topEvents.value.map(ev => ({
    value: ev.event,
    label: ev.label,
    icon: EVENT_CATEGORY_META[ev.category].icon,
    iconColor: EVENT_CATEGORY_META[ev.category].color,
    count: ev.count,
  })))
const activeCategoryChip = computed<CategoryFilter | null>(() => (activeEvent.value === 'all' ? category.value : null))
const activeEventLabel = computed(() => {
  if (activeEvent.value === 'all')
    return ''

  return topEvents.value.find(ev => ev.event === activeEvent.value)?.label ?? activeEvent.value
})
const formattedSelectedDate = computed(() => {
  if (!props.selectedDate)
    return ''

  const parsed = parseServerDate(`${props.selectedDate}T00:00:00Z`)

  return parsed
    ? parsed.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : props.selectedDate
})
const panelMetaText = computed(() => {
  const countLabel = `${total.value.toLocaleString('ru-RU')} записей`

  if (props.selectedDate)
    return `${countLabel} за ${formattedSelectedDate.value}`

  if (periodDays.value === 1)
    return `${countLabel} за последние 24 ч`

  return `${countLabel} за последние ${periodDays.value} дн.`
})
const groupedDays = computed(() => groupUserEvents(items.value))
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / limit)))

watch(() => props.userId, () => {
  page.value = 1
  category.value = 'all'
  activeEvent.value = 'all'
  expandedBursts.value = {}
  load()
})
watch(() => props.selectedDate, () => {
  page.value = 1
  expandedBursts.value = {}
  load()
})

async function load() {
  const id = ++latest
  const date = props.selectedDate || undefined
  query.merge({
    tab: 'events',
    date,
    days: periodDays.value,
    category: category.value,
    event: activeEvent.value,
    eventPage: page.value,
  })
  loading.value = true
  error.value = ''

  try {
    const res = await admin.getUserEvents(props.userId, {
      page: page.value,
      limit,
      category: category.value,
      event: activeEvent.value !== 'all' ? activeEvent.value : undefined,
      days: props.selectedDate ? undefined : periodDays.value,
      date,
    })

    if (id !== latest)
      return

    items.value = res.data
    topEvents.value = res.topEvents
    categoryCounts.value = res.categoryCounts ?? null
    total.value = res.total
    expandedBursts.value = {}
  }
  catch (e: unknown) {
    if (id !== latest)
      return

    error.value = (e as Error).message || 'Не удалось загрузить события пользователя'
  }
  finally {
    if (id === latest)
      loading.value = false
  }
}
function selectPeriod(days: PeriodDays) {
  periodDays.value = days
  page.value = 1

  if (props.selectedDate) {
    emit('clearDate')

    return
  }

  load()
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
function clearEventFilter() {
  activeEvent.value = 'all'
  page.value = 1
  load()
}
function onPageChange(p: number) {
  page.value = p
  load()
}
function toggleBurst(id: string) {
  expandedBursts.value[id] = !expandedBursts.value[id]
}
function formatVisitRange(startIso: string, endIso: string): string {
  const start = formatTimeShort(startIso)
  const end = formatTimeShort(endIso)

  return start === end ? start : `${start}–${end}`
}
function formatEventsCount(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100

  if (mod10 === 1 && mod100 !== 11)
    return `${count} событие`

  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14))
    return `${count} события`

  return `${count} событий`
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
        {{ panelMetaText }}
      </template>

      <div class="controls">
        <KitChipGroup
          :model-value="activeCategoryChip"
          :items="categoryPills"
          surface="inset"
          aria-label="Категория событий"
          @update:model-value="selectCategory"
        />

        <KitTabs
          :model-value="periodDays"
          :items="periodTabs"
          variant="segmented"
          size="sm"
          surface="inset"
          aria-label="Период событий"
          @update:model-value="selectPeriod"
        />
      </div>

      <div v-if="selectedDate || activeEvent !== 'all'" class="active-filters">
        <div v-if="selectedDate" class="filter-chip">
          <KitBadge variant="accent" pill>
            <Icon icon="mdi:calendar-outline" />
            <span>День: {{ formattedSelectedDate }}</span>
          </KitBadge>
          <KitBtn
            variant="ghost"
            size="sm"
            icon
            title="Сбросить фильтр по дню"
            aria-label="Сбросить фильтр по дню"
            @click="emit('clearDate')"
          >
            <Icon icon="mdi:close" />
          </KitBtn>
        </div>

        <div v-if="activeEvent !== 'all'" class="filter-chip">
          <KitBadge variant="info" pill>
            <Icon icon="mdi:filter-outline" />
            <span>Событие: {{ activeEventLabel }}</span>
          </KitBadge>
          <KitBtn
            variant="ghost"
            size="sm"
            icon
            title="Сбросить фильтр по событию"
            aria-label="Сбросить фильтр по событию"
            @click="clearEventFilter"
          >
            <Icon icon="mdi:close" />
          </KitBtn>
        </div>
      </div>

      <div v-if="loading" class="skeletons">
        <KitSkeleton
          v-for="i in 6"
          :key="i"
          height="44px"
          border-radius="6px"
        />
      </div>

      <div v-else-if="groupedDays.length" class="days">
        <section v-for="day in groupedDays" :key="day.dayKey" class="day-group">
          <div class="day-head">
            <span class="day-label">{{ day.label }}</span>
            <span class="day-count">{{ formatEventsCount(day.totalEvents) }}</span>
          </div>

          <div v-for="visit in day.visits" :key="visit.id" class="visit-card">
            <div class="visit-head">
              <span class="visit-title">
                <Icon icon="mdi:clock-time-four-outline" />
                Сессия · {{ formatVisitRange(visit.startIso, visit.endIso) }}
              </span>
              <span class="visit-meta">
                <template v-if="visit.durationSeconds >= 60">
                  {{ formatDuration(visit.durationSeconds) }} ·
                </template>
                {{ formatEventsCount(visit.totalEvents) }}
              </span>
            </div>

            <ol class="timeline">
              <li v-for="entry in visit.entries" :key="entry.id" class="entry">
                <div class="row">
                  <span
                    class="dot"
                    :style="{
                      backgroundColor: EVENT_CATEGORY_META[entry.lead.category].bgColor,
                      color: EVENT_CATEGORY_META[entry.lead.category].color,
                    }"
                  >
                    <Icon :icon="EVENT_CATEGORY_META[entry.lead.category].icon" />
                  </span>

                  <div class="content">
                    <div class="head">
                      <span class="label">{{ entry.lead.label }}</span>
                      <KitBtn
                        v-if="entry.count > 1"
                        variant="ghost"
                        size="sm"
                        @click="toggleBurst(entry.id)"
                      >
                        <Icon :icon="expandedBursts[entry.id] ? 'mdi:chevron-up' : 'mdi:chevron-down'" />
                        <span>×{{ entry.count }}</span>
                      </KitBtn>
                      <code class="code">{{ entry.lead.event }}</code>
                    </div>

                    <div v-if="entry.tags.length" class="tags">
                      <span
                        v-for="(tag, idx) in entry.tags"
                        :key="idx"
                        class="tag"
                      >
                        {{ tag }}
                      </span>
                    </div>
                  </div>

                  <div class="time">
                    <div class="rel">
                      {{ formatRelativeTime(entry.lastIso) }}
                    </div>
                    <div class="exact">
                      <template v-if="entry.count > 1">
                        {{ formatVisitRange(entry.firstIso, entry.lastIso) }}
                      </template>
                      <template v-else>
                        {{ formatTimeWithSeconds(entry.lead.createdAt) }}
                      </template>
                    </div>
                  </div>
                </div>

                <ul v-if="entry.count > 1 && expandedBursts[entry.id]" class="burst-list">
                  <li v-for="sub in entry.items" :key="sub.id" class="burst-item">
                    <span class="burst-time">{{ formatTimeWithSeconds(sub.createdAt) }}</span>
                    <span class="burst-label">{{ sub.label }}</span>
                  </li>
                </ul>
              </li>
            </ol>
          </div>
        </section>
      </div>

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

.controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}

.active-filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.skeletons {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.days {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.day-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.day-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 0 2px;
}

.day-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
}

.day-count {
  font-size: 11.5px;
  color: var(--fg-secondary-color, #8e867b);
}

.visit-card {
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 8px;
  overflow: hidden;
}

.visit-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 7px 12px;
  background: var(--bg-secondary-color, #ece6de);
  border-bottom: 1px solid var(--border-secondary-color, #d9d1c7);
  font-size: 11.5px;
  color: var(--fg-secondary-color, #8e867b);
}

.visit-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 500;
  color: var(--fg-primary-color, #4a443c);
}

.visit-meta {
  font-variant-numeric: tabular-nums;
}

.timeline {
  list-style: none;
  margin: 0;
  padding: 0 10px;
  display: flex;
  flex-direction: column;
}

.entry {
  border-bottom: 1px solid var(--border-secondary-color, #d9d1c7);
}

.entry:last-child {
  border-bottom: none;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 2px;
}

.dot {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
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
  gap: 6px;
}

.label {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--fg-primary-color, #4a443c);
}

.code {
  font-size: 11px;
  color: var(--fg-secondary-color, #8e867b);
  background: var(--bg-secondary-color, #ece6de);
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
  background: var(--bg-secondary-color, #ece6de);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  padding: 1px 7px;
  border-radius: 999px;
}

.time {
  text-align: right;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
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

.burst-list {
  list-style: none;
  margin: 0 0 8px 42px;
  padding: 6px 10px;
  background: var(--bg-secondary-color, #ece6de);
  border-radius: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.burst-item {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11.5px;
  color: var(--fg-secondary-color, #8e867b);
}

.burst-time {
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  color: var(--fg-primary-color, #4a443c);
}
</style>
