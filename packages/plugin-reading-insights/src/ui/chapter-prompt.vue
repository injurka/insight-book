<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useText } from '../locales'
import { ranges } from '../model/profile'
import { useInsights } from '../model/runtime'

interface Props {
  book: LearningBook
  page: number
  toc?: LearningBook['toc'] | null
}

const props = defineProps<Props>()

const t = useText()
const {
  book,
  settings,
  savePace,
  api,
  load,
} = useInsights()

const dismissed = ref(false)
let start = Date.now()
let elapsed = 0

const chapter = computed(() => settings.value.prompt && ranges({ ...props.book, toc: props.toc ?? props.book.toc }).find(item => item.first === props.page))

watch([() => props.book.id, api.scope, () => props.toc], () => {
  void load({ ...props.book, toc: props.toc ?? props.book.toc })
}, { immediate: true })

watch(() => props.page, (page, old) => {
  if (book.value?.id === props.book.id && page === old + 1)
    savePace(old, Math.round((elapsed + (document.hidden ? 0 : Date.now() - start)) / 1000))

  elapsed = 0
  start = Date.now()
  dismissed.value = false
})

function onVisibility() {
  if (document.hidden)
    elapsed += Date.now() - start
  else
    start = Date.now()
}

onMounted(() => document.addEventListener('visibilitychange', onVisibility))
onUnmounted(() => document.removeEventListener('visibilitychange', onVisibility))
</script>

<template>
  <aside v-if="chapter && !dismissed" class="chapter-prompt">
    <button type="button" @click="api.openBook(props.book.id, page)">
      {{ t('before') }} <strong>{{ chapter.title || t('introChapter') }}</strong> →
    </button>
    <button type="button" :aria-label="t('close')" @click="dismissed = true">
      ×
    </button>
  </aside>
</template>

<style scoped>
.chapter-prompt {
  position: fixed;
  right: 14px;
  bottom: calc(130px + env(safe-area-inset-bottom));
  z-index: 40;
  display: flex;
  background: var(--bg-secondary-color);
  border: 1px solid var(--border-secondary-color);
  border-radius: 14px;
  max-width: min(400px, 92vw);
  box-shadow: 0 6px 25px #0002;
}
button {
  padding: 12px;
  text-align: left;
  color: var(--fg-accent-color);
  font: inherit;
  border: 0;
  background: none;
  cursor: pointer;
}
</style>
