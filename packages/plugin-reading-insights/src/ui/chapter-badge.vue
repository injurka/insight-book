<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import { computed, watch } from 'vue'
import { knownShare, useText } from '../locales'
import { useInsights } from '../model/runtime'

interface Props {
  book: LearningBook
  page?: number
}

const props = defineProps<Props>()
const t = useText()
const { load, chapterMap, book, settings } = useInsights()
const chapter = computed(() => book.value?.id === props.book.id && chapterMap.value.get(props.page ?? 0))

watch(() => props.book.id, () => {
  if (settings.value.showDifficulty || settings.value.showTime || settings.value.showPercent)
    void load(props.book)
}, { immediate: true })
</script>

<template>
  <span v-if="chapter && chapter.total && (settings.showDifficulty || settings.showPercent || settings.showTime)" class="chapter-badge" :class="settings.showDifficulty ? chapter.difficulty : undefined">
    <span v-if="settings.showDifficulty">{{ t(chapter.difficulty) }}</span>
    <span v-if="settings.showPercent" :title="t('known')">{{ knownShare(chapter.counts.known, chapter.words.length) }}</span>
    <span v-if="settings.showTime">~{{ chapter.minutes }} {{ t('minute') }}</span>
  </span>
</template>

<style scoped>
.chapter-badge {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  color: var(--fg-secondary-color);
  font-size: 0.75rem;
}
.chapter-badge.easy {
  color: var(--fg-success-color, #309562);
}
.chapter-badge.medium {
  color: var(--fg-warning-color, #b27b12);
}
.chapter-badge.hard {
  color: var(--fg-error-color, #d35d52);
}
@media (max-width: 580px) {
  .chapter-badge {
    display: grid;
    grid-template-columns: auto auto;
    gap: 2px 6px;
    text-align: right;
    font-size: 0.69rem;
  }
  .chapter-badge span:first-child {
    grid-column: 1/-1;
  }
}
</style>
