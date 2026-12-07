<script setup lang="ts">
import type { UserHeatmapDay } from '~/01.shared/types/models'
import { computed, ref } from 'vue'
import { formatDuration } from '~/03.domain/user'

interface Props {
  days: UserHeatmapDay[]
}
type ActivityLevel = 0 | 1 | 2 | 3 | 4
interface CalendarCell {
  date: string
  level: ActivityLevel
  data: UserHeatmapDay | null
}

const props = defineProps<Props>()
const emit = defineEmits<{
  selectDate: [date: string]
}>()

const MS_PER_DAY = 86_400_000
const DAYS_BACK = 181
const MONTHS = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек']
const WEEKDAY_LABELS = ['Пн', '', 'Ср', '', 'Пт', '', '']
const hoveredCell = ref<CalendarCell | null>(null)

const weeks = computed(() => buildWeeks(props.days))
const monthLabels = computed(() => weeks.value.map((_, index) => monthLabelFor(weeks.value, index)))

function resolveActivityLevel(entry: UserHeatmapDay | null): ActivityLevel {
  if (!entry)
    return 0

  if (entry.count >= 20)
    return 4

  if (entry.count >= 10)
    return 3

  if (entry.count >= 4)
    return 2

  return entry.count >= 1 || entry.activeSeconds > 0 ? 1 : 0
}
function buildWeeks(days: UserHeatmapDay[]): CalendarCell[][] {
  const byDate = new Map(days.map(d => [d.date, d]))
  const today = new Date()
  today.setUTCHours(
    0,
    0,
    0,
    0,
  )

  const start = new Date(today.getTime() - DAYS_BACK * MS_PER_DAY)
  const mondayOffset = (start.getUTCDay() + 6) % 7
  const firstMs = start.getTime() - mondayOffset * MS_PER_DAY
  const totalDays = Math.round((today.getTime() - firstMs) / MS_PER_DAY) + 1

  const cells = Array.from({ length: totalDays }, (_, index): CalendarCell => {
    const date = new Date(firstMs + index * MS_PER_DAY).toISOString().slice(0, 10)
    const data = byDate.get(date) ?? null

    return { date, level: resolveActivityLevel(data), data }
  })

  return Array.from({ length: Math.ceil(cells.length / 7) }, (_, w) => cells.slice(w * 7, w * 7 + 7))
}
function monthOf(week: CalendarCell[] | undefined): number | null {
  return week ? Number(week[0].date.slice(5, 7)) - 1 : null
}
function monthLabelFor(weeks: CalendarCell[][], index: number): string {
  const current = monthOf(weeks[index])
  const previous = index > 0 ? monthOf(weeks[index - 1]) : null

  if (current === null || current === previous)
    return ''

  if (index === 0 && monthOf(weeks[2]) !== current)
    return ''

  return MONTHS[current]
}
function formatDateRu(dateStr: string): string {
  const [y, m, d] = dateStr.split('-')

  return `${d}.${m}.${y}`
}
function handleSelectCell(cell: CalendarCell) {
  if (cell.level === 0)
    return

  emit('selectDate', cell.date)
}
</script>

<template>
  <div class="heatmap" :style="{ '--weeks': weeks.length }">
    <div class="months">
      <span />
      <span v-for="(label, idx) in monthLabels" :key="idx" class="month">{{ label }}</span>
    </div>

    <div class="grid" @mouseleave="hoveredCell = null">
      <span v-for="(label, idx) in WEEKDAY_LABELS" :key="`wd-${idx}`" class="weekday">{{ label }}</span>
      <template v-for="week in weeks">
        <div
          v-for="cell in week"
          :key="cell.date"
          class="cell"
          :class="[`level-${cell.level}`, { clickable: cell.level > 0 }]"
          :role="cell.level > 0 ? 'button' : undefined"
          :tabindex="cell.level > 0 ? 0 : undefined"
          :aria-label="cell.level > 0 ? `Показать события за ${formatDateRu(cell.date)}` : undefined"
          @mouseenter="hoveredCell = cell"
          @click="handleSelectCell(cell)"
          @keydown.enter.prevent="handleSelectCell(cell)"
          @keydown.space.prevent="handleSelectCell(cell)"
        />
      </template>
    </div>

    <div class="footer">
      <div class="inspector">
        <template v-if="hoveredCell">
          <strong>{{ formatDateRu(hoveredCell.date) }}:</strong>
          <template v-if="hoveredCell.data">
            {{ formatDuration(hoveredCell.data.activeSeconds) }} ·
            {{ hoveredCell.data.pagesRead }} стр. ·
            +{{ hoveredCell.data.wordsAdded }} / {{ hoveredCell.data.wordsReviewed }} сл.
          </template>
          <template v-else>
            нет активности
          </template>
        </template>
        <template v-else>
          Наведите на ячейку для деталей · клик откроет события дня
        </template>
      </div>

      <div class="legend">
        <span>Меньше</span>
        <span class="legend-cell level-0" />
        <span class="legend-cell level-1" />
        <span class="legend-cell level-2" />
        <span class="legend-cell level-3" />
        <span class="legend-cell level-4" />
        <span>Больше</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.heatmap {
  --heatmap-gap: 3px;
  --heatmap-gutter: 24px;

  display: flex;
  flex-direction: column;
  gap: 6px;
  height: 100%;
}

.months,
.grid {
  display: grid;
  gap: var(--heatmap-gap);
}

.months {
  grid-template-columns: var(--heatmap-gutter) repeat(var(--weeks), minmax(0, 1fr));
  font-size: 11px;
  color: var(--fg-secondary-color, #8e867b);
}

.month {
  white-space: nowrap;
  overflow: visible;
}

.grid {
  grid-template-columns: var(--heatmap-gutter) repeat(var(--weeks), minmax(0, 1fr));
  grid-template-rows: repeat(7, auto);
  grid-auto-flow: column;
}

.weekday {
  align-self: center;
  font-size: 10.5px;
  color: var(--fg-secondary-color, #8e867b);
}

.cell {
  width: 100%;
  aspect-ratio: 1;
  border-radius: 3px;
  transition: transform 0.1s;
}

.grid .cell:hover {
  transform: scale(1.2);
}

.clickable {
  cursor: pointer;
}

.clickable:focus-visible {
  outline: 2px solid var(--fg-accent-color, #4b8266);
  outline-offset: 1px;
}

.level-0 {
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
}

.level-1 {
  background: #c7dfd0;
}

.level-2 {
  background: #8ec0a4;
}

.level-3 {
  background: #5d9b79;
}

.level-4 {
  background: #35674d;
}

.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: auto;
  padding-top: 6px;
  font-size: 11.5px;
  color: var(--fg-secondary-color, #8e867b);
}

.inspector strong {
  color: var(--fg-primary-color, #4a443c);
}

.legend {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.legend-cell {
  width: 12px;
  height: 12px;
  border-radius: 3px;
}
</style>
