<script setup lang="ts">
import type { AdminUserDetailedAnalytics } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { KitBadge, KitPanel } from '@injurka/insight-book-ui-kit'
import { computed } from 'vue'

interface Props {
  totals: AdminUserDetailedAnalytics['totals']
}

const props = defineProps<Props>()

const learnedPercent = computed(() => {
  if (props.totals.totalWords <= 0)
    return 0

  return Math.round((props.totals.learnedWords / props.totals.totalWords) * 100)
})

const items = computed(() => [
  {
    key: 'books',
    icon: 'mdi:bookshelf',
    label: 'Книг',
    value: props.totals.booksCount,
    badge: '',
    badgeTitle: '',
  },
  {
    key: 'pages',
    icon: 'mdi:book-open-page-variant-outline',
    label: 'Страниц прочитано',
    value: props.totals.pagesRead,
    badge: '',
    badgeTitle: '',
  },
  {
    key: 'words',
    icon: 'mdi:book-alphabet',
    label: 'Слов в словаре',
    value: props.totals.totalWords,
    badge: props.totals.totalWords > 0 ? `${learnedPercent.value}% выуч.` : '',
    badgeTitle: props.totals.totalWords > 0
      ? `Выучено ${props.totals.learnedWords.toLocaleString('ru-RU')} из ${props.totals.totalWords.toLocaleString('ru-RU')} слов (${learnedPercent.value}%)`
      : '',
  },
  {
    key: 'reviews',
    icon: 'mdi:cards-outline',
    label: 'Повторений',
    value: props.totals.wordsReviewed,
    badge: '',
    badgeTitle: '',
  },
  {
    key: 'highlights',
    icon: 'mdi:marker',
    label: 'Заметок',
    value: props.totals.highlightsCount,
    badge: '',
    badgeTitle: '',
  },
  {
    key: 'quizzes',
    icon: 'mdi:head-question-outline',
    label: 'Квизов пройдено',
    value: props.totals.quizzesCompleted,
    badge: '',
    badgeTitle: '',
  },
])
</script>

<template>
  <KitPanel title="Контент и обучение" icon="mdi:school-outline">
    <div class="totals">
      <div v-for="item in items" :key="item.key" class="item">
        <Icon :icon="item.icon" class="icon" />
        <div class="texts">
          <div class="value-row">
            <span class="value">{{ item.value.toLocaleString('ru-RU') }}</span>
            <KitBadge
              v-if="item.badge"
              variant="accent"
              size="sm"
              :title="item.badgeTitle"
            >
              {{ item.badge }}
            </KitBadge>
          </div>
          <div class="label">
            {{ item.label }}
          </div>
        </div>
      </div>
    </div>
  </KitPanel>
</template>

<style scoped>
.totals {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
}

.item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--bg-primary-color, #f3efe9);
  border: 1px solid var(--border-secondary-color, #d9d1c7);
}

.icon {
  font-size: 22px;
  color: var(--fg-accent-color, #4b8266);
  flex-shrink: 0;
}

.texts {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.value-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.value {
  font-size: 17px;
  font-weight: 700;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  color: var(--fg-primary-color, #4a443c);
}

.label {
  font-size: 12px;
  color: var(--fg-secondary-color, #8e867b);
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
