<script setup lang="ts">
import type { AnalysisHistoryItem, AnalysisSource } from '~/01.shared/store/analysis/analysis.store'
import type { LlmAnalysis } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { KitErrorBoundary } from '@injurka/insight-book-ui-kit'
import { computed, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { pluginManager } from '~/00.plugins/plugin-manager'
import { useTextQuoteHighlights } from '~/01.shared/composables/use-text-quote-highlights'
import { useToast } from '~/01.shared/composables/use-toast'
import { useTts } from '~/01.shared/composables/use-tts'
import { normalizeString } from '~/01.shared/lib/helpers'
import { useAnalysisStore } from '~/01.shared/store/analysis/analysis.store'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { KitSkeleton } from '~/02.kit/atoms/kit-skeleton/ui'
import { KitTooltip } from '~/02.kit/molecules/kit-tooltip/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { QuoteModal } from '~/04.features/quote-modal'
import { useLibraryStore } from '~/05.modules/library'
import { useHighlightsStore, useReaderStore } from '~/05.modules/reader'

interface Props {
  floatingPosition?: { x: number } | null
  hideQuoteActions?: boolean
  hideDictionaryActions?: boolean
  source?: AnalysisSource
}

const props = withDefaults(defineProps<Props>(), {
  floatingPosition: null,
  hideQuoteActions: false,
  hideDictionaryActions: false,
})
const emit = defineEmits<{
  floatingChange: [floating: boolean]
  floatingMove: [x: number]
}>()

const { locale, t } = useI18n()
const analysisStore = useAnalysisStore()
const authStore = useAuthStore()
const networkStore = useNetworkStore()
const toast = useToast()
const { speak, stop, isPlaying, isLoading } = useTts()
const readerStore = useReaderStore()
const libraryStore = useLibraryStore()
const highlightsStore = useHighlightsStore()
const originalSentence = useTemplateRef<HTMLElement>('originalSentence')

const isPinned = ref(true)
const showHistory = ref(false)
const isSavingHighlight = ref(false)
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
  color: '#fde047',
  note: '',
  analysisData: null,
})

const bookLanguage = computed(() => normalizeLanguageCode(props.source?.language || readerStore.currentBook?.language))
const ttsLanguage = computed(() => props.source?.language || analysisStore.activeLanguage || (readerStore.currentBook || libraryStore.currentBookInfo)?.language || 'en')
const readerSentence = computed(() => analysisStore.sidebarOpen ? analysisStore.sidebarSentence?.trim() : null)
const sentenceActionWidgets = computed(() => {
  const language = normalizeLanguageCode(locale.value)

  return pluginManager.getWidgets('reader:sentence-analysis-actions').filter(({ props }) =>
    props?.bookLanguage === bookLanguage.value
    && (!Array.isArray(props.interfaceLanguages) || props.interfaceLanguages.includes(language)))
})

const bookQuotes = computed(() => {
  const book = readerStore.currentBook || libraryStore.currentBookInfo

  return book ? highlightsStore.highlights.filter(item => Number(item.bookId) === Number(book.id)) : []
})
const matchingHighlight = computed(() => {
  if (!analysisStore.sidebarSentence)
    return null

  const rawNorm = normalizeString(analysisStore.sidebarSentence)
  const book = readerStore.currentBook || libraryStore.currentBookInfo

  if (!book)
    return null

  return highlightsStore.highlights.find((item) => {
    const hNorm = normalizeString(item.text)

    return Number(item.bookId) === Number(book.id) && rawNorm === hNorm
  })
})
const shouldHideQuoteActions = computed(() => {
  return props.hideQuoteActions || props.hideDictionaryActions || Boolean(analysisStore.hideDictionaryActions)
})
const canSaveQuote = computed(() => {
  const book = readerStore.currentBook || libraryStore.currentBookInfo

  return Boolean(book) && !shouldHideQuoteActions.value
})

watch(() => analysisStore.sidebarSentence, () => {
  showHistory.value = false

  if (isPlaying.value || isLoading.value)
    stop()
})
watch(() => analysisStore.sidebarOpen, (isOpen) => {
  if (!isOpen && (isPlaying.value || isLoading.value))
    stop()
})

function togglePinned() {
  isPinned.value = !isPinned.value
  emit('floatingChange', !isPinned.value)
}
function loadHistoryItem(item: AnalysisHistoryItem) {
  analysisStore.handleSentenceAnalysis(item.sentence, undefined, props.source)
  showHistory.value = false
}
function playTTS() {
  if (!analysisStore.sidebarSentence)
    return

  if (isPlaying.value || isLoading.value) {
    stop()
  }
  else {
    speak(analysisStore.sidebarSentence, ttsLanguage.value, props.source?.bookId)
  }
}
async function toggleHighlight() {
  const book = readerStore.currentBook || libraryStore.currentBookInfo

  if (!book)
    return

  if (matchingHighlight.value) {
    await highlightsStore.deleteHighlight(matchingHighlight.value.id)

    return
  }

  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  modalInitialData.value = {
    text: analysisStore.sidebarSentence!,
    translation: analysisStore.sidebarAnalysis?.translation || '',
    color: '#fde047',
    note: '',
    analysisData: analysisStore.sidebarAnalysis || null,
  }
  isSaveModalOpen.value = true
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
  const book = readerStore.currentBook || libraryStore.currentBookInfo

  if (!book || isSavingHighlight.value)
    return

  isSavingHighlight.value = true

  try {
    const pageNum = readerStore.currentPage?.pageNum || 1
    const chapter = getChapterTitle(pageNum)

    await highlightsStore.createHighlight({
      bookId: book.id,
      text: data.text,
      color: data.color,
      pageNum,
      chapter,
      translation: data.translation,
      note: data.note || null,
      analysisData: data.analysisData || analysisStore.sidebarAnalysis || null,
    })
    isSaveModalOpen.value = false
  }
  catch (err) {
    console.error(err)
  }
  finally {
    isSavingHighlight.value = false
  }
}

useTextQuoteHighlights(originalSentence, bookQuotes, () => analysisStore.sidebarSentence)

onUnmounted(() => stop())
</script>

<template>
  <KitDialog
    v-model:visible="analysisStore.sidebarOpen"
    class="sentence-analysis-dialog"
    :title="showHistory ? t('analysis.sessionHistory') : t('analysis.aiAnalysis')"
    :max-width="650"
    icon="mdi:text-search"
    :floating="!isPinned"
    :floating-position="floatingPosition"
    :persistent="!isPinned"
    :key-trigger="analysisStore.sidebarSentence"
    @floating-move="emit('floatingMove', $event)"
  >
    <template #header-actions>
      <KitTooltip
        v-if="authStore.user?.role === 'admin' && !showHistory && analysisStore.sidebarAnalysis"
        :text="t('analysis.refreshSentenceAnalysis')"
        placement="bottom"
      >
        <button
          type="button"
          class="dialog-icon-btn"
          :aria-label="t('analysis.refreshSentenceAnalysis')"
          :aria-busy="analysisStore.isAnalyzing"
          :disabled="analysisStore.isAnalyzing || networkStore.effectiveOffline"
          @click="analysisStore.refreshSentenceAnalysis()"
        >
          <Icon :icon="analysisStore.isAnalyzing ? 'mdi:loading' : 'mdi:refresh'" :class="{ 'spin-animation': analysisStore.isAnalyzing }" />
        </button>
      </KitTooltip>
      <KitTooltip :text="showHistory ? t('analysis.hideHistory') : t('analysis.sessionHistory')" placement="bottom">
        <button
          class="dialog-icon-btn"
          :class="{ 'is-active': showHistory }"
          @click="showHistory = !showHistory"
        >
          <Icon icon="mdi:history" />
        </button>
      </KitTooltip>
      <KitTooltip :text="isPinned ? t('analysis.unpin') : t('analysis.pin')" placement="bottom-end">
        <button
          class="dialog-icon-btn pin-btn"
          :class="{ 'is-active': !isPinned }"
          @click="togglePinned"
        >
          <Icon :icon="isPinned ? 'mdi:pin' : 'mdi:pin-off-outline'" />
        </button>
      </KitTooltip>
    </template>

    <div v-if="showHistory" class="history-content">
      <div v-if="analysisStore.analysisHistory.length === 0" class="empty-history">
        {{ t('analysis.noSentencesAnalyzed') }}
      </div>
      <div v-else class="history-list">
        <div
          v-for="(item, idx) in analysisStore.analysisHistory"
          :key="idx"
          class="history-card"
          @click="loadHistoryItem(item)"
        >
          <div class="history-sentence">
            {{ item.sentence }}
          </div>
          <div v-if="item.analysis.transcription" class="history-transcription">
            {{ item.analysis.transcription }}
          </div>
          <div class="history-translation">
            {{ item.analysis.translation }}
          </div>
        </div>
      </div>
    </div>

    <template v-else>
      <div v-if="analysisStore.isAnalyzing && !analysisStore.sidebarAnalysis" class="analysis-loading">
        <KitSkeleton width="100%" height="20px" class="mb-3" />
        <KitSkeleton width="80%" height="20px" class="mb-3" />
        <KitSkeleton width="90%" height="20px" />
        <p class="loading-text">
          {{ t('analysis.analyzing') }}
        </p>
      </div>

      <div v-else-if="analysisStore.sidebarAnalysis" class="analysis-content">
        <div class="sentence-header">
          <div class="sentence-content js-tooltip-selectable">
            <div ref="originalSentence" class="original-sentence">
              {{ analysisStore.sidebarSentence }}
            </div>
            <div v-if="analysisStore.sidebarAnalysis.transcription" class="sentence-transcription">
              {{ analysisStore.sidebarAnalysis.transcription }}
            </div>
          </div>

          <div class="sentence-actions">
            <KitTooltip :text="t('analysis.voice')" placement="top-end">
              <button class="action-btn" @click="playTTS">
                <Icon
                  :icon="isLoading ? 'mdi:loading' : (isPlaying ? 'mdi:stop' : 'mdi:volume-high')"
                  :class="{ 'pulse-animation': isPlaying, 'spin-animation': isLoading }"
                />
              </button>
            </KitTooltip>

            <template v-if="readerSentence">
              <KitErrorBoundary
                v-for="widget in sentenceActionWidgets"
                :key="JSON.stringify([widget.pluginId, widget.id, readerSentence])"
                :label="widget.pluginId"
                compact
              >
                <component
                  :is="widget.component"
                  :sentence="readerSentence"
                  @open="stop"
                />
              </KitErrorBoundary>
            </template>

            <KitTooltip
              v-if="canSaveQuote"
              :text="matchingHighlight ? t('analysis.removeHighlight') : t('analysis.saveToDict')"
              placement="top-end"
            >
              <button class="action-btn" :class="{ 'is-saved': matchingHighlight }" @click="toggleHighlight">
                <Icon :icon="isSavingHighlight ? 'mdi:loading' : (matchingHighlight ? 'mdi:bookmark' : 'mdi:bookmark-outline')" :class="{ 'spin-animation': isSavingHighlight }" />
              </button>
            </KitTooltip>
          </div>
        </div>

        <div class="analysis-block">
          <h3><Icon icon="mdi:translate" class="inline-icon" /> {{ t('analysis.translation') }}</h3>
          <p class="translation-text">
            {{ analysisStore.sidebarAnalysis.translation }}
          </p>
        </div>

        <div v-if="analysisStore.sidebarAnalysis.grammarRules?.length" class="analysis-block">
          <h3><Icon icon="mdi:puzzle-outline" class="inline-icon" /> {{ t('analysis.grammar') }}</h3>
          <div v-for="(rule, idx) in analysisStore.sidebarAnalysis.grammarRules" :key="idx" class="grammar-card">
            <div class="rule-pattern">
              {{ rule.pattern }}
            </div>
            <div class="rule-exp">
              {{ rule.explanation }}
            </div>
            <div v-if="rule.example" class="rule-ex">
              {{ t('analysis.example') }}: {{ rule.example }}
            </div>
          </div>
        </div>

        <div v-if="analysisStore.sidebarAnalysis.vocabulary?.length" class="analysis-block">
          <h3><Icon icon="mdi:book-open-page-variant-outline" class="inline-icon" /> {{ t('analysis.vocabulary') }}</h3>
          <ul class="vocab-list">
            <template v-for="(v, idx) in analysisStore.sidebarAnalysis.vocabulary" :key="idx">
              <li v-if="v && v.word">
                <div class="vocab-word">
                  <span class="dict-word">{{ v.word }}</span>
                  <span v-if="v.transcription" class="dict-transcription">{{ v.transcription }}</span>
                </div>
                <div class="vocab-meaning">
                  {{ v.meaning }}
                </div>
                <div v-if="v.usageInContext" class="vocab-context">
                  {{ t('analysis.context') }}: {{ v.usageInContext }}
                </div>
              </li>
            </template>
          </ul>
        </div>
      </div>
    </template>
  </KitDialog>

  <QuoteModal
    v-if="canSaveQuote"
    v-model:visible="isSaveModalOpen"
    mode="create"
    :initial-data="modalInitialData"
    @save="handleSaveQuote"
  />
</template>

<style lang="scss" scoped>
.history-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.empty-history {
  text-align: center;
  color: var(--fg-secondary-color);
  padding: 32px 0;
  font-style: italic;
}
.history-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.history-card {
  padding: 12px;
  background-color: var(--bg-secondary-color);
  border: 1px solid var(--border-secondary-color);
  border-radius: 8px;
  cursor: pointer;
  transition:
    border-color 0.2s,
    background-color 0.2s;
  &:hover {
    background-color: var(--bg-hover-color);
    border-color: var(--fg-accent-color);
  }
  .history-sentence {
    font-size: 1.05rem;
    font-weight: 500;
    color: var(--fg-primary-color);
    margin-bottom: 4px;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .history-transcription {
    font-size: 0.85rem;
    color: var(--fg-secondary-color);
    margin-bottom: 4px;
    font-style: italic;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .history-translation {
    font-size: 0.9rem;
    color: var(--fg-secondary-color);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
}
.analysis-loading {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 24px 0;
  text-align: center;
  .loading-text {
    margin-top: 16px;
    color: var(--fg-secondary-color);
    font-style: italic;
  }
}
.analysis-content {
  .sentence-header {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    margin-bottom: 24px;

    .sentence-actions {
      display: flex;
      flex-direction: column;
      gap: 8px;
      flex-shrink: 0;

      :deep(.action-btn) {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 40px;
        height: 40px;
        border-radius: 8px;
        background-color: var(--bg-tertiary-color);
        border: 1px solid var(--border-secondary-color);
        color: var(--fg-accent-color);
        font-size: 1.5rem;
        cursor: pointer;
        transition: all 0.2s;
        &:hover {
          background-color: var(--bg-hover-color);
          color: var(--fg-primary-color);
        }
        &.is-saved {
          color: #e3b341;
          background-color: rgba(227, 179, 65, 0.1);
          border-color: rgba(227, 179, 65, 0.3);
          &:hover {
            background-color: rgba(227, 179, 65, 0.2);
          }
        }
      }
    }

    .sentence-content {
      align-self: stretch;
      justify-content: center;
      flex-grow: 1;
      padding: 14px 16px;
      background-color: var(--bg-tertiary-color);
      border-left: 4px solid var(--fg-accent-color);
      border-radius: 4px 8px 8px 4px;
      display: flex;
      flex-direction: column;
      min-height: 88px;
      gap: 6px;

      .original-sentence {
        font-size: 1.3rem;
        font-weight: 500;
        margin: 0;
        font-family: inherit;
      }
      .sentence-transcription {
        font-size: 1.05rem;
        color: var(--fg-secondary-color);
        line-height: 1.4;
      }
    }
  }
  .analysis-block {
    margin-bottom: 24px;
    h3 {
      font-size: 1.1rem;
      margin-bottom: 12px;
      color: var(--fg-accent-color);
      display: flex;
      align-items: center;
      gap: 8px;
      .inline-icon {
        font-size: 1.3rem;
      }
    }
  }
  .translation-text {
    font-size: 1.05rem;
    line-height: 1.5;
  }
  .grammar-card {
    background-color: var(--bg-secondary-color);
    border: 1px solid var(--border-secondary-color);
    padding: 12px;
    border-radius: 8px;
    margin-bottom: 12px;
    .rule-pattern {
      font-weight: bold;
      color: var(--fg-primary-color);
      margin-bottom: 4px;
    }
    .rule-exp {
      font-size: 0.95rem;
      color: var(--fg-secondary-color);
      margin-bottom: 6px;
    }
    .rule-ex {
      font-size: 0.9rem;
      font-style: italic;
      color: var(--fg-muted-color);
    }
  }
  .vocab-list {
    list-style: none;
    padding: 0;
    margin: 0;
    li {
      padding: 12px 0;
      border-bottom: 1px dashed var(--border-secondary-color);
      &:last-child {
        border-bottom: none;
      }
      .vocab-word {
        margin-bottom: 4px;
      }
      .vocab-meaning {
        font-size: 0.95rem;
        margin-bottom: 4px;
      }
      .vocab-context {
        font-size: 0.85rem;
        color: var(--fg-secondary-color);
      }
    }
  }
}
.pulse-animation {
  animation: pulse-op 1.2s ease-in-out infinite;
  transform-origin: center;
  display: inline-block;
  color: var(--fg-accent-color);
}
.spin-animation {
  animation: spin 1s linear infinite;
  display: inline-block;
}
@keyframes pulse-op {
  0% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.6;
    transform: scale(0.85);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@include media-down(md) {
  .analysis-content {
    .sentence-header {
      gap: 8px;

      .sentence-content {
        min-height: 80px;
      }

      .sentence-actions :deep(.action-btn) {
        width: 36px;
        height: 36px;
      }
    }
  }
}
@include media-down(sm) {
  .pin-btn {
    display: none !important;
  }
}
</style>
