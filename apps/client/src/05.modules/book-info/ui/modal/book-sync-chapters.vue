<script setup lang="ts">
import type { SyncChapter } from '../../lib/sync-chapters'
import { useI18n } from 'vue-i18n'
import { KitCheckbox } from '~/02.kit/atoms/kit-checkbox/ui'

interface Props {
  chapters: SyncChapter[]
}

const props = defineProps<Props>()
const selected = defineModel<Set<number>>({ required: true })
const { t } = useI18n()

function pageRange(chapter: SyncChapter) {
  const pages = chapter.first === chapter.last ? String(chapter.first) : `${chapter.first}–${chapter.last}`

  return t('bookInfo.chapterRange', { pages })
}

function toggle(first: number) {
  const next = new Set(selected.value)

  if (!next.delete(first))
    next.add(first)

  selected.value = next
}

function toggleAll() {
  selected.value = selected.value.size === props.chapters.length
    ? new Set()
    : new Set(props.chapters.map(chapter => chapter.first))
}
</script>

<template>
  <div class="sync-chapters">
    <KitCheckbox
      :label="t('bookInfo.allChapters')"
      :model-value="selected.size === chapters.length"
      @update:model-value="toggleAll"
    >
      <template #label>
        <span>{{ t('bookInfo.allChapters') }}</span>
        <span class="chapter-count">{{ selected.size }} / {{ chapters.length }}</span>
      </template>
    </KitCheckbox>
    <div class="chapter-list">
      <KitCheckbox
        v-for="chapter in chapters"
        :key="chapter.first"
        :label="[chapter.title || t('bookInfo.beforeChapters'), pageRange(chapter)].join(' · ')"
        :model-value="selected.has(chapter.first)"
        @update:model-value="toggle(chapter.first)"
      >
        <template #label>
          <span>{{ chapter.title || t('bookInfo.beforeChapters') }}</span>
          <span class="page-range">{{ pageRange(chapter) }}</span>
        </template>
      </KitCheckbox>
    </div>
  </div>
</template>

<style scoped>
.sync-chapters {
  padding: 4px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 12px;
}

.sync-chapters .kit-checkbox {
  width: 100%;
  min-height: 38px;
  padding-inline: 10px;
  gap: 12px;
  font-size: 0.9rem;
  overflow-wrap: anywhere;
}

.sync-chapters .kit-checkbox:hover {
  background: var(--bg-hover-color);
}

.chapter-count,
.page-range {
  margin-left: auto;
  color: var(--fg-secondary-color);
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.chapter-list {
  display: grid;
  max-height: clamp(48px, 90dvh - 544px, 154px);
  overflow-y: auto;
  overscroll-behavior: contain;
  border-top: 1px solid var(--border-secondary-color);
  padding: 4px 2px 2px 14px;
}
</style>
