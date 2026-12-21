<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import type { ChapterWord } from '../model/profile'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { KitBtn, KitDialog } from '~/02.kit'
import { useText } from '../locales'
import { useInsights } from '../model/runtime'
import PracticeWord from './practice-word.vue'

interface Props {
  book: LearningBook
  page: number
  toc?: LearningBook['toc'] | null
}

const props = defineProps<Props>()

const t = useText()
const {
  book,
  chapters,
  completeWord,
  readerPracticeOpen,
  loading,
  error,
  savePace,
  api,
  load,
} = useInsights()

const words = ref<ChapterWord[]>([])
const index = ref(0)
let start = Date.now()
let elapsed = 0

const current = computed(() => words.value[index.value])
const chapter = computed(() => book.value?.id === props.book.id
  ? chapters.value.find(part => part.first <= props.page && props.page <= part.last)
  : undefined)

watch([() => props.book.id, api.scope, () => props.toc], loadBook, { immediate: true })
watch([() => props.book.id, () => chapter.value?.first, api.scope], () => {
  words.value = []
  index.value = 0
})
watch([readerPracticeOpen, () => chapter.value?.first, loading], ([visible]) => {
  if (visible && !loading.value && chapter.value && !words.value.length)
    words.value = chapter.value.recommendations.slice()
}, { immediate: true })
watch(readerPracticeOpen, (visible) => {
  if (document.hidden)
    return

  if (visible)
    elapsed += Date.now() - start
  else
    start = Date.now()
})
watch(() => props.page, (page, old) => {
  if (book.value?.id === props.book.id && page === old + 1)
    savePace(old, Math.round((elapsed + (document.hidden || readerPracticeOpen.value ? 0 : Date.now() - start)) / 1000))

  elapsed = 0
  start = Date.now()
  readerPracticeOpen.value = false
})

function loadBook() {
  void load({ ...props.book, toc: props.toc ?? props.book.toc })
}
function complete(known: boolean) {
  if (!chapter.value || !current.value)
    return

  completeWord(
    props.book,
    chapter.value.first,
    current.value.word,
    known,
  )
  index.value++
}
function onVisibility() {
  if (readerPracticeOpen.value)
    return

  if (document.hidden)
    elapsed += Date.now() - start
  else
    start = Date.now()
}

onMounted(() => document.addEventListener('visibilitychange', onVisibility))
onUnmounted(() => {
  readerPracticeOpen.value = false
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>

<template>
  <KitDialog
    v-model:visible="readerPracticeOpen"
    :title="t('prepareChapter')"
    icon="mdi:book-open-page-variant-outline"
    :max-width="480"
    :minimizable="false"
    :resizable="false"
  >
    <div v-if="readerPracticeOpen" class="reader-practice">
      <p v-if="loading" role="status">
        {{ t('loading') }}
      </p>
      <template v-else-if="error">
        <p role="alert">
          {{ t('error') }}
        </p>
        <KitBtn variant="tonal" @click="loadBook">
          {{ t('refresh') }}
        </KitBtn>
      </template>
      <template v-else>
        <div class="chapter">
          <span>{{ chapter?.title || t('introChapter') }}</span>
          <span v-if="current">{{ index + 1 }} / {{ words.length }}</span>
        </div>
        <PracticeWord
          v-if="current"
          :key="current.word"
          :book="props.book"
          :item="current"
          in-reader
          @complete="complete"
        />
        <template v-else>
          <p role="status">
            {{ words.length ? t('done') : chapter?.total ? t('noPractice') : t('empty') }}
          </p>
          <KitBtn variant="tonal" @click="readerPracticeOpen = false">
            {{ t('close') }}
          </KitBtn>
        </template>
      </template>
    </div>
  </KitDialog>
</template>

<style scoped>
.reader-practice {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  text-align: center;
  overflow-wrap: anywhere;
  gap: 16px;
}
.chapter {
  display: flex;
  justify-content: space-between;
  text-align: start;
  gap: 12px;
  color: var(--fg-secondary-color);
  font-size: 0.9rem;
}
.chapter span:nth-child(2) {
  white-space: nowrap;
}
</style>
