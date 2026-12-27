<script setup lang="ts">
import type { Highlight, LlmAnalysis } from '~/01.shared/types/models'
import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/vue'
import { Icon } from '@iconify/vue'
import { useI18n } from 'vue-i18n'
import { KitSafeHtml } from '~/02.kit/atoms/kit-safe-html/ui'
import { KitTooltip } from '~/02.kit/molecules/kit-tooltip/ui'
import { useAnalysisStore } from '~/03.domain/analysis'
import { useTts } from '~/03.domain/analysis/speech'
import { useHighlightsStore } from '~/03.domain/highlight'
import { useReadingStore } from '~/03.domain/reading'
import { useRepos } from '~/03.domain/repositories'
import { QuoteModal } from '../../quote'

export interface BubbleBox {
  id?: string | number
  text: string
  html?: string
}
interface Props {
  box: BubbleBox | null
  anchor: string | null
  highlightId?: number
  ambiguousQuotes: Highlight[]
  referenceEl: HTMLElement | null
}

defineOptions({
  inheritAttrs: false,
})
const props = defineProps<Props>()

const repos = useRepos()
const highlightsStore = useHighlightsStore()
const readerStore = useReadingStore()
const { t } = useI18n()
const analysisStore = useAnalysisStore()
const {
  speak,
  stop,
  isPlaying,
  isLoading,
  currentText,
} = useTts()

const selectedId = ref<number | null>(null)
const highlightColors = ['#fde047', '#86efac', '#f472b6', '#93c5fd', '#c4b5fd']
const isSaveModalOpen = ref(false)
const modalInitialData = ref<{
  text: string
  translation: string
  color: string
  note: string
  analysisData?: LlmAnalysis | null
}>({
  text: '',
  translation: '',
  color: highlightColors[0],
  note: '',
  analysisData: null,
})
const isFetchingTranslation = ref(false)
const isSavingHighlight = ref(false)
const draft = shallowRef<{ bookId: number, pageNum: number, anchor: string } | null>(null)
const floating = ref<HTMLElement | null>(null)

const { x, y, strategy } = useFloating(toRef(props, 'referenceEl'), floating, {
  placement: 'bottom',
  strategy: 'fixed',
  middleware: [offset(8), flip(), shift({ padding: 12 })],
  whileElementsMounted: autoUpdate,
})

const removableId = computed(() => props.highlightId ?? props.ambiguousQuotes.find(q => q.id === selectedId.value)?.id)
const bubbleText = computed(() => props.box?.text?.replace(/\n+/g, '') || '')
const isBubblePlaying = computed(() => isPlaying.value && currentText.value === bubbleText.value)
const isBubbleLoading = computed(() => isLoading.value && currentText.value === bubbleText.value)
const style = computed(() => {
  const isPositioned = x.value != null && y.value != null

  return {
    position: strategy.value,
    top: `${y.value ?? 0}px`,
    left: `${x.value ?? 0}px`,
    visibility: isPositioned ? 'visible' as const : 'hidden' as const,
  }
})

watch(() => props.anchor, () => {
  selectedId.value = null
})
watch(isSaveModalOpen, (open) => {
  if (!open)
    draft.value = null
})
watch(() => readerStore.currentPage?.localImageUrl, () => {
  isSaveModalOpen.value = false
})

async function translateDraft(active: NonNullable<typeof draft.value>, text: string, language: string) {
  try {
    const cached = await repos.analysis.getLocalAnalysis(text, language)

    if (draft.value !== active)
      return

    const result = cached?.translation ? cached : await repos.analysis.analyze(active.bookId, text, language)

    if (draft.value === active) {
      modalInitialData.value.translation = result.translation || ''
      modalInitialData.value.analysisData = result
    }
  }
  catch (error) {
    console.warn('Translation failed', error)
  }
  finally {
    if (draft.value === active)
      isFetchingTranslation.value = false
  }
}
async function openSaveModal() {
  const book = readerStore.currentBook
  const page = readerStore.currentPage

  if (!props.box?.text || !book || !page || !props.anchor)
    return

  const active = { bookId: book.id, pageNum: page.pageNum, anchor: props.anchor }
  draft.value = active
  const text = bubbleText.value
  modalInitialData.value = {
    text,
    translation: '',
    color: highlightColors[0],
    note: '',
    analysisData: null,
  }
  isSaveModalOpen.value = true
  isFetchingTranslation.value = true

  await translateDraft(active, text, book.language)
}
function getChapterTitle(pageNum: number): string | null {
  if (!readerStore.currentToc || !readerStore.currentToc.length)
    return null

  let currentItem = null

  for (const item of readerStore.currentToc) {
    if (item.pageNum !== undefined && item.pageNum <= pageNum) {
      if (!currentItem || item.pageNum > (currentItem.pageNum || 0))
        currentItem = item
    }
  }

  return currentItem ? currentItem.title : null
}
async function handleSaveQuote(data: { text: string, translation: string, note: string, color: string, analysisData?: LlmAnalysis | null }) {
  if (!draft.value || isSavingHighlight.value)
    return

  const { bookId, pageNum, anchor } = draft.value
  const chapter = getChapterTitle(pageNum)

  isSavingHighlight.value = true

  try {
    await highlightsStore.createHighlight({
      bookId,
      text: data.text,
      color: data.color,
      pageNum,
      chapter,
      translation: data.translation,
      note: data.note || null,
      mangaAnchor: anchor,
      analysisData: data.text === modalInitialData.value.text ? data.analysisData || modalInitialData.value.analysisData : null,
    })

    isSaveModalOpen.value = false
    analysisStore.closePopover()
  }
  catch (err) {
    console.error('Failed to create highlight', err)
  }
  finally {
    isSavingHighlight.value = false
  }
}
async function deleteHighlight() {
  const id = removableId.value

  if (id === undefined)
    return

  try {
    await highlightsStore.deleteHighlight(id)
  }
  catch (err) {
    console.error('Failed to delete highlight', err)
  }
}
function analyzeSentence() {
  const box = props.box

  if (box?.text) {
    const readerStore = useReadingStore()
    const text = box.text.replace(/\n+/g, '')
    let context = ''

    const blocks = readerStore.currentPage?.ocrBlocks || []
    const idx = blocks.findIndex(b => b.id === box.id)

    if (idx !== -1) {
      const prev = idx > 0 ? blocks[idx - 1].text.replace(/\n+/g, '') : ''
      const next = idx < blocks.length - 1 ? blocks[idx + 1].text.replace(/\n+/g, '') : ''
      context = `${prev} [${text}] ${next}`.trim()
    }

    analysisStore.closePopover()
    analysisStore.handleSentenceAnalysis(text, context)
  }
}
function playTTS() {
  const text = bubbleText.value

  if (text) {
    if (isBubblePlaying.value || isBubbleLoading.value)
      stop(text)

    else
      speak(text)
  }
}

onUnmounted(() => {
  if (bubbleText.value)
    stop(bubbleText.value)
})
</script>

<template>
  <Transition name="fade">
    <div
      v-if="box && referenceEl"
      ref="floating"
      class="bubble-popover-container"
      :style="style"
      v-bind="$attrs"
    >
      <select
        v-if="ambiguousQuotes.length"
        v-model="selectedId"
        class="quote-choice"
        :aria-label="t('manga.chooseQuote')"
        @click.stop
      >
        <option :value="null">
          {{ t('manga.chooseQuote') }}
        </option>
        <option v-for="quote in ambiguousQuotes" :key="quote.id" :value="quote.id">
          #{{ quote.id }} — {{ quote.note || quote.translation || quote.text }}
        </option>
      </select>
      <div class="bubble-actions" @mousedown.stop @touchstart.stop>
        <KitTooltip :text="t('analysis.aiAnalysis')" placement="top">
          <button class="action-btn" :aria-label="t('analysis.aiAnalysis')" @click.stop="analyzeSentence">
            <Icon icon="mdi:text-search" />
          </button>
        </KitTooltip>
        <KitTooltip :text="t('analysis.voice')" placement="top">
          <button class="action-btn" :aria-label="t('analysis.voice')" @click.stop="playTTS">
            <Icon
              :icon="isBubbleLoading ? 'mdi:loading' : (isBubblePlaying ? 'mdi:stop' : 'mdi:volume-high')"
              :class="{ 'spin-animation': isBubbleLoading, 'pulse-animation': isBubblePlaying }"
            />
          </button>
        </KitTooltip>

        <KitTooltip v-if="removableId !== undefined" :text="t('analysis.removeHighlight')" placement="top">
          <button
            class="action-btn delete-btn"
            :aria-label="t('analysis.removeHighlight')"
            @click.stop="deleteHighlight"
          >
            <Icon icon="mdi:marker-cancel" />
          </button>
        </KitTooltip>
        <template v-else>
          <div v-if="isSavingHighlight" class="action-btn" style="cursor: default;">
            <Icon icon="mdi:loading" class="spin-animation" style="color: var(--fg-accent-color);" />
          </div>
          <KitTooltip v-else :text="t('analysis.saveToNotebook')" placement="top">
            <button
              class="action-btn"
              :aria-label="t('analysis.saveToNotebook')"
              @click.stop="openSaveModal"
            >
              <Icon icon="mdi:bookmark-plus-outline" />
            </button>
          </KitTooltip>
        </template>
      </div>

      <div class="bubble-popover js-tooltip-selectable">
        <KitSafeHtml
          class="bubble-popover-text"
          mode="manga"
          :html="box.html || box.text.replace(/\n+/g, '')"
        />
      </div>
    </div>
  </Transition>

  <QuoteModal
    v-model:visible="isSaveModalOpen"
    mode="create"
    :initial-data="modalInitialData"
    :is-fetching-translation="isFetchingTranslation"
    @save="handleSaveQuote"
  />
</template>

<style lang="scss" scoped>
.quote-choice {
  max-width: 100%;
  color: var(--fg-primary-color);
  background: var(--bg-primary-color);
}

.bubble-popover-container {
  position: fixed;
  z-index: var(--z-modal, 1250);
  display: flex;
  align-items: center;
  gap: 12px;
  pointer-events: none;
}

.bubble-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: auto;

  .action-btn {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background-color: rgba(var(--bg-tertiary-color-rgb, 33, 38, 45), 0.95);
    backdrop-filter: blur(16px);
    border: 1px solid var(--border-primary-color);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    color: var(--fg-primary-color);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: all 0.2s;
    font-size: 1.4rem;

    &:hover {
      background-color: var(--bg-hover-color);
      color: var(--fg-accent-color);
    }
  }

  .action-btn.color-btn {
    border-color: rgba(0, 0, 0, 0.1);
  }

  .action-btn.delete-btn {
    color: var(--fg-error-color, #ef4444);
    border-color: var(--fg-error-color, #ef4444);
  }
}

.bubble-popover {
  background-color: rgba(var(--bg-tertiary-color-rgb, 33, 38, 45), 0.95);
  backdrop-filter: blur(16px);
  border: 1px solid var(--border-primary-color);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25);
  padding: 12px;
  border-radius: 12px;
  max-width: 400px;
  width: max-content;
  color: var(--fg-primary-color);
  user-select: none;
  pointer-events: auto;

  .bubble-popover-text {
    font-size: 1.25rem;
    line-height: 1.5;
    text-align: left;
    writing-mode: horizontal-tb;
    word-break: break-word;
    cursor: pointer;

    :deep(.sentence) {
      display: inline;
      cursor: pointer;
      border-radius: 4px;
      transition: background-color 0.2s ease;

      &:hover,
      &.is-hovered {
        background-color: var(--bg-hover-color);
      }
    }

    :deep(.word) {
      padding: 0;
      border-radius: 4px;
      transition:
        background-color 0.1s,
        color 0.1s;

      &.add-space {
        padding-right: 0.25em;
      }
      &.is-punctuation {
        cursor: default;
      }
      &.is-active {
        background-color: var(--fg-accent-color);
        color: var(--bg-primary-color);

        &.add-space {
          font-weight: inherit;
        }
      }
    }
  }
}

.fade-enter-active,
.fade-leave-active {
  transition:
    opacity 0.2s,
    transform 0.2s;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translateY(-5px);
}

.spin-animation {
  animation: spin 1s linear infinite;
}

.pulse-animation {
  animation: pulse-op 1.2s ease-in-out infinite;
  color: var(--fg-accent-color);
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes pulse-op {
  0% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.85;
    transform: scale(0.9);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}

@include media-down(sm) {
  .bubble-popover-container {
    flex-direction: column-reverse;
    align-items: flex-end;
  }

  .bubble-actions {
    flex-direction: row;
  }
}
</style>
