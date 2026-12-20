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

function chapterLabel(chapter: SyncChapter) {
  const title = chapter.title || t('bookInfo.beforeChapters')
  const pages = chapter.first === chapter.last ? String(chapter.first) : `${chapter.first}–${chapter.last}`

  return t('bookInfo.chapterRange', { title, pages })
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
    />
    <div class="chapter-list">
      <KitCheckbox
        v-for="chapter in chapters"
        :key="chapter.first"
        :label="chapterLabel(chapter)"
        :model-value="selected.has(chapter.first)"
        @update:model-value="toggle(chapter.first)"
      />
    </div>
  </div>
</template>

<style scoped>
.sync-chapters {
  padding: 8px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 12px;
}

.chapter-list {
  display: grid;
  max-height: 150px;
  overflow-y: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
  padding: 2px 2px 2px 16px;
}

.chapter-list > * {
  min-height: 36px;
}
</style>
