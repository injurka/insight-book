<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, nextTick, onMounted, onUnmounted, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRepos } from '~/00.plugins/di'
import { useAppWakeLock } from '~/01.shared/composables/use-app-wake-lock'
import { useDelayedLoading } from '~/01.shared/composables/use-delayed-loading'
import { lazyComponent } from '~/01.shared/lib/lazy-component'
import { useAnalysisStore } from '~/01.shared/store/analysis/analysis.store'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitSafeHtml } from '~/02.kit/atoms/kit-safe-html/ui'
import { KitTooltip } from '~/02.kit/molecules/kit-tooltip/ui'
import { useTextSelection } from '~/04.features/analysis'
import { PluginSlot } from '~/04.features/plugin-slot'
import { useMangaBubbles } from '../composables/use-manga-bubbles'
import { usePanZoom } from '../composables/use-pan-zoom'
import { useQuoteHighlights } from '../composables/use-quote-highlights'
import { useReaderContent } from '../composables/use-reader-content'
import { useReaderDomHighlights } from '../composables/use-reader-dom-highlights'
import { useReaderHotkeys } from '../composables/use-reader-hotkeys'
import { useReaderNavigation } from '../composables/use-reader-navigation'
import { useReaderScroll } from '../composables/use-reader-scroll'
import { useReadingSession } from '../composables/use-reading-session'
import { useScrollRestoration } from '../composables/use-scroll-restoration'
import { useReaderStore } from '../store/reader.store'
import ReaderTocDialog from './dialog/reader-toc-dialog.vue'
import ReaderFooter from './partials/reader-footer.vue'
import ReaderHeader from './partials/reader-header.vue'
import ReaderLoader from './partials/reader-loader.vue'
import ReaderPageAnalysisDialog from './partials/reader-page-analysis-dialog.vue'

const { t } = useI18n()
const readerStore = useReaderStore()
const analysisStore = useAnalysisStore()
const settingsStore = useGlobalSettingsStore()
const readerViewRef = useTemplateRef<HTMLElement>('readerViewRef')
const mangaContainerRef = useTemplateRef<HTMLElement>('mangaContainerRef')
const mangaWrapperRef = useTemplateRef<HTMLElement>('mangaWrapperRef')
const showSpinner = useDelayedLoading(computed(() => readerStore.isPageLoading), 1000)
const {
  isRestoringScroll,
  saveScrollPosition,
  restoreScrollPosition,
  setScrollIntent,
} = useScrollRestoration(
  readerViewRef,
  () => readerStore.currentBook?.id,
  () => readerStore.currentPage?.pageNum,
  () => readerStore.isPageLoading,
)
const { onSentenceHover, onSentenceOut } = useReaderDomHighlights(readerViewRef)
const { prevPage, nextPage, goToPage } = useReaderNavigation(setScrollIntent)
const { onPointerDown, onPointerUp, onWordClick } = useTextSelection()
const {
  scale,
  panX,
  panY,
  isPanning,
  isPinching,
  dragDist,
  resetZoom,
  zoomBy,
} = usePanZoom(mangaContainerRef, mangaWrapperRef)
const {
  activeBubble,
  activeAnchor,
  matchingQuote,
  ambiguousQuotes,
  bubbleReference,
  handleBubbleClick,
  handleBubblePointerDown,
  closeBubblePopover,
  handleBubblePopoverClick,
  getBoxStyle,
  getOuterNumberStyle,
  getBubbleHighlightStyle,
} = useMangaBubbles(onPointerDown, onWordClick)
const { isHeaderVisible, onScroll } = useReaderScroll(saveScrollPosition, closeBubblePopover, isRestoringScroll)
const { parallelTranslations } = useReaderContent()
const auth = useAuthStore()
const repos = useRepos()

const GrammarPopover = lazyComponent(() => import('~/04.features/analysis/ui/popover/grammar-popover.vue'))
const BubblePopover = lazyComponent(() => import('~/05.modules/analysis/ui/popover/bubble-popover.vue'))
const PageAnalysisModal = lazyComponent(() => import('~/04.features/analysis/ui/modal/page-analysis-modal.vue'))
const SelectionTooltip = lazyComponent(() => import('~/05.modules/analysis/ui/selection-tooltip.vue'))
const SentenceAnalysis = lazyComponent(() => import('~/05.modules/analysis/ui/sentence-analysis.vue'))
const WordPopover = lazyComponent(() => import('~/05.modules/analysis/ui/popover/word-popover.vue'))
const fitWidth = ref(false)

const enhancedModel = computed(() => repos.analysis.chatgpt?.selection.enhanced)
const canRefreshOcr = computed(() => Boolean(enhancedModel.value) || auth.user?.role === 'admin')
const refreshLabel = computed(() => enhancedModel.value ? t('chatgpt.improve', { model: enhancedModel.value }) : t('manga.refresh'))
const parallel = computed(() => settingsStore.parallelViewMode !== 'none'
  && readerStore.currentBook?.language !== settingsStore.appLanguage)
const bubbles = computed(() => (readerStore.currentPage?.ocrBlocks ?? []).map((box, idx) => ({
  box,
  number: idx + 1,
  located: box.w > 0 && box.h > 0,
  style: getBoxStyle(box),
  numberStyle: getOuterNumberStyle(box),
  highlight: getBubbleHighlightStyle(box),
})))

watch(() => readerStore.currentPage?.localImageUrl, async () => {
  const page = readerStore.currentPage
  fitWidth.value = Boolean(page?.imageHeight && page.imageWidth && page.imageHeight > page.imageWidth * 2.5)
  resetZoom()
  closeBubblePopover()
  await nextTick()

  if (readerViewRef.value)
    readerViewRef.value.scrollTop = 0
}, { immediate: true })
watch([fitWidth, parallel], resetZoom)
watch(() => readerStore.currentPage?.ocrBlocks, () => closeBubblePopover())
watch(() => readerStore.isPageLoading, (loading) => {
  if (loading)
    closeBubblePopover()
})

function handleWrapperClick(e: MouseEvent) {
  if (dragDist.value > 10 && scale.value > 1) {
    dragDist.value = 0

    return
  }

  onWordClick(e)
}

useAppWakeLock(() => analysisStore.isManualPageAnalysisActive || analysisStore.isAutoPageAnalysisActive)
useReadingSession()
useReaderHotkeys(prevPage, nextPage)
useQuoteHighlights(readerViewRef, [parallelTranslations])

onMounted(() => {
  document.addEventListener('click', closeBubblePopover)
})
onUnmounted(() => {
  document.removeEventListener('click', closeBubblePopover)
})
</script>

<template>
  <div ref="readerViewRef" class="manga-reader-view" @scroll.passive="onScroll">
    <ReaderHeader :is-visible="isHeaderVisible" />

    <div v-if="readerStore.failedMangaPage" class="manga-error" role="alert">
      {{ t('manga.imageError', { page: readerStore.failedMangaPage }) }}
      <KitBtn size="sm" @click="goToPage(readerStore.failedMangaPage)">
        {{ t('network.retryBtn') }}
      </KitBtn>
    </div>

    <div v-if="!showSpinner && readerStore.currentPage?.localImageUrl" class="manga-toolbar">
      <KitTooltip :text="t('manga.zoomOut')" placement="bottom">
        <KitBtn
          size="sm"
          variant="text"
          :aria-label="t('manga.zoomOut')"
          :disabled="scale <= 1"
          @click="zoomBy(1 / 1.4)"
        >
          <Icon icon="mdi:magnify-minus-outline" />
        </KitBtn>
      </KitTooltip>
      <KitTooltip :text="t('manga.reset')" placement="bottom">
        <KitBtn
          size="sm"
          variant="text"
          :aria-label="t('manga.reset')"
          @click="resetZoom"
        >
          {{ Math.round(scale * 100) }}%
        </KitBtn>
      </KitTooltip>
      <KitTooltip :text="t('manga.zoomIn')" placement="bottom">
        <KitBtn
          size="sm"
          variant="text"
          :aria-label="t('manga.zoomIn')"
          :disabled="scale >= 5"
          @click="zoomBy(1.4)"
        >
          <Icon icon="mdi:magnify-plus-outline" />
        </KitBtn>
      </KitTooltip>
      <KitTooltip :text="t('manga.width')" placement="bottom">
        <KitBtn
          size="sm"
          variant="text"
          :aria-pressed="fitWidth"
          :aria-label="t('manga.width')"
          @click="fitWidth = !fitWidth"
        >
          <Icon :icon="fitWidth ? 'mdi:fit-to-screen-outline' : 'mdi:arrow-expand-horizontal'" />
        </KitBtn>
      </KitTooltip>
      <KitTooltip v-if="canRefreshOcr && readerStore.mangaOcrState === 'ready'" :text="refreshLabel" placement="bottom">
        <KitBtn
          size="sm"
          variant="text"
          :aria-label="refreshLabel"
          @click="readerStore.loadMangaOcr(true)"
        >
          <Icon icon="mdi:refresh" />
        </KitBtn>
      </KitTooltip>
      <span class="ocr-status" role="status">
        <template v-if="readerStore.mangaOcrState === 'loading'">{{ t('manga.recognizing') }}</template>
        <button
          v-else-if="readerStore.mangaOcrState === 'error'"
          type="button"
          class="ocr-retry"
          @click="readerStore.loadMangaOcr(canRefreshOcr && Boolean(readerStore.currentPage?.ocrBlocks))"
        >
          {{ t('manga.retryOcr') }}
        </button>
        <template v-else-if="readerStore.mangaOcrState === 'ready' && !bubbles.length">{{ t('manga.empty') }}</template>
      </span>
    </div>

    <div class="reader-content-wrapper" :class="{ 'fit-width': fitWidth }">
      <ReaderLoader :show="showSpinner" />

      <Transition name="fade-in-only">
        <div
          v-if="readerStore.currentPage?.localImageUrl"
          v-show="!showSpinner"
          :key="readerStore.currentPage.pageNum"
          class="manga-layout-wrapper page-enter-anim"
          :class="{ 'is-parallel': parallel }"
        >
          <div ref="mangaContainerRef" class="manga-container left-pane">
            <div
              ref="mangaWrapperRef"
              class="manga-page-wrapper js-tooltip-selectable"
              :style="{
                transform: `translate(${panX}px, ${panY}px) scale(${scale})`,
                transformOrigin: '0 0',
                cursor: scale > 1 ? (isPanning ? 'grabbing' : 'grab') : 'default',
                transition: isPinching || isPanning ? 'none' : 'transform 0.1s ease-out',
                willChange: 'transform',
              }"
              @click="handleWrapperClick"
              @mouseup="onPointerUp"
              @touchend="onPointerUp"
              @touchcancel="onPointerUp"
              @mouseleave="onPointerUp"
            >
              <img
                :src="readerStore.currentPage.localImageUrl"
                :alt="t('manga.page', { title: readerStore.currentBook?.title, page: readerStore.currentPage.pageNum })"
                class="manga-image"
                @load="restoreScrollPosition"
              >

              <div class="ocr-overlay">
                <template v-for="{ box, number, located, highlight, style, numberStyle } in bubbles" :key="box.id">
                  <button
                    v-if="located"
                    type="button"
                    class="ocr-bubble"
                    :aria-label="box.text"
                    :class="[
                      {
                        'is-active': (activeBubble?.id === box.id && settingsStore.mangaOcrDisplayMode === 'popover') || parallel,
                        'mode-hover': settingsStore.mangaOcrDisplayMode === 'hover',
                        'mode-popover': settingsStore.mangaOcrDisplayMode === 'popover' || parallel,
                        'has-parallel': parallel,
                        'has-highlight': Boolean(highlight['--hl-bg']),
                      },
                    ]"
                    :style="[style, highlight]"
                    @mousedown="handleBubblePointerDown($event, box)"
                    @touchstart="handleBubblePointerDown($event, box)"
                    @click="handleBubbleClick($event, box, dragDist, scale)"
                  >
                    <KitSafeHtml
                      v-if="settingsStore.mangaOcrDisplayMode === 'hover'"
                      tag="span"
                      class="bubble-text-preview"
                      mode="manga"
                      :html="box.html || box.text.replace(/\n+/g, '')"
                    />
                  </button>
                  <div
                    v-if="parallel && located"
                    class="bubble-number-outer"
                    :style="numberStyle"
                  >
                    {{ number }}
                  </div>
                </template>
              </div>
            </div>
          </div>
          <div v-if="parallel" class="manga-translations-pane right-pane">
            <div class="translations-scroll">
              <div
                v-for="(trans, idx) in parallelTranslations"
                :key="trans.id"
                class="manga-translation-item"
                @click="onWordClick"
                @mousedown="onPointerDown"
                @touchstart="onPointerDown"
                @mouseup="onPointerUp"
                @touchend="onPointerUp"
                @touchcancel="onPointerUp"
                @mouseleave="onPointerUp"
                @pointerover="onSentenceHover"
                @pointerout="onSentenceOut"
              >
                <div class="translation-number">
                  {{ idx + 1 }}
                </div>
                <KitSafeHtml class="translation-html" mode="manga" :html="trans.html" />
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </div>

    <div v-if="!showSpinner && bubbles.some(b => !b.located)" class="unplaced-text">
      <button
        v-for="{ box, number } in bubbles.filter(b => !b.located)"
        :key="box.id"
        type="button"
        @click="handleBubbleClick($event, box, 0, 1)"
      >
        {{ number }}. {{ box.text }}
      </button>
    </div>
    <GrammarPopover />
    <BubblePopover
      :anchor="activeAnchor"
      :highlight-id="matchingQuote?.id"
      :ambiguous-quotes="ambiguousQuotes"
      :box="activeBubble"
      :reference-el="bubbleReference"
      @click.stop="handleBubblePopoverClick"
      @mousedown.stop="onPointerDown($event, activeBubble?.text)"
      @touchstart.stop="onPointerDown($event, activeBubble?.text)"
      @mouseup="onPointerUp"
      @touchend="onPointerUp"
      @touchcancel="onPointerUp"
      @mouseleave="onPointerUp"
      @pointerover="onSentenceHover"
      @pointerout="onSentenceOut"
    />

    <PluginSlot
      v-if="readerStore.currentBook && readerStore.currentPage"
      position="reader:chapter-start"
      :book="readerStore.currentBook"
      :page="readerStore.currentPage.pageNum"
      :toc="readerStore.currentToc"
    />
    <ReaderTocDialog @go-to="goToPage" />
    <WordPopover />
    <SelectionTooltip />
    <SentenceAnalysis />
    <ReaderPageAnalysisDialog />
    <PageAnalysisModal />

    <ReaderFooter @prev="prevPage" @next="nextPage" @go-to="goToPage" />
  </div>
</template>

<style lang="scss" scoped>
.manga-reader-view {
  --manga-top: calc(74px + env(safe-area-inset-top, 0px));
  --manga-toolbar-height: 44px;
  --manga-footer-height: 50px;

  padding-top: var(--manga-top);
  height: 100%;
  padding-bottom: env(safe-area-inset-bottom, 0px);
  display: flex;
  flex-direction: column;
  background-color: var(--bg-primary-color);
  overflow-y: auto;
  overflow-x: hidden;

  &[data-theme='light'] {
    background-color: #f5f5f5;
  }
  &[data-theme='dark'] {
    background-color: #0d1117;
  }
}

.manga-toolbar,
.manga-error,
.unplaced-text {
  position: relative;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 6px 12px;
  background: var(--bg-primary-color);
  flex-shrink: 0;
  font-size: 0.875rem;
}

.manga-toolbar {
  position: sticky;
  top: 0;
  min-height: var(--manga-toolbar-height);

  .ocr-status:empty {
    display: none;
  }
}

.manga-error {
  position: fixed;
  inset-inline: 0;
  top: calc(76px + env(safe-area-inset-top, 0px));
  z-index: 8;
  box-shadow: 0 2px 8px rgb(0 0 0 / 15%);
}

.ocr-retry,
.unplaced-text button {
  background: var(--bg-secondary-color);
  border: 0;
  border-radius: 8px;
  padding: 8px;
  color: var(--fg-accent-color);
  cursor: pointer;
}

.unplaced-text {
  flex-direction: column;
  align-items: stretch;
  button {
    text-align: start;
  }
}

.reader-content-wrapper {
  position: relative;
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;

  &.fit-width {
    .manga-page-wrapper,
    .manga-image {
      width: 100%;
      max-height: none;
    }
  }
}

.reader-footer {
  min-height: var(--manga-footer-height);
  padding-block: 6px;
}

.manga-layout-wrapper {
  flex: 1 0 auto;
  display: flex;
  padding-inline: 16px;

  @include media-down(sm) {
    padding-inline: 8px;
  }

  &.is-parallel {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));

    .left-pane {
      justify-content: flex-end;
      padding-right: 20px;
    }

    .right-pane {
      // Only the scan determines the grid row height.
      contain: size;
      min-height: 0;
      overflow-y: auto;
      border-left: 1px dashed var(--border-secondary-color);
      padding-inline: 20px 8px;
    }

    @include media-down(md) {
      grid-template-columns: minmax(0, 1fr);

      .left-pane {
        padding-right: 0;
        justify-content: center;
      }

      .right-pane {
        contain: none;
        max-height: 50dvh;
        border-left: none;
        border-top: 1px dashed var(--border-secondary-color);
        padding: 12px 4px 0;
        margin-top: 12px;
      }
    }
  }
}

.manga-container {
  display: flex;
  justify-content: center;
  align-items: flex-start;
  width: 100%;
  user-select: none;
  overflow: clip;
}

.manga-translations-pane {
  display: flex;
  flex-direction: column;

  .translations-scroll {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 16px;
    width: 100%;
    max-width: 600px;
  }

  .manga-translation-item {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    color: var(--fg-primary-color);
    font-size: 1.1rem;
    line-height: 1.6;

    .translation-number {
      flex-shrink: 0;
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background-color: var(--fg-accent-color);
      color: var(--bg-primary-color);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 600;
      font-size: 0.9rem;
    }

    .translation-html {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;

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
        border-radius: 4px;
        &.is-active {
          background-color: var(--fg-accent-color);
          color: var(--bg-primary-color);
          -webkit-text-stroke: 0.03em currentColor;
          paint-order: stroke fill;

          &.add-space {
            -webkit-text-stroke: 0;
          }
        }
      }
      :deep(.untranslated-text) {
        opacity: 0.4;
      }
      :deep(.parallel-sentence) {
        display: block;

        & + .parallel-sentence {
          margin-top: 8px;
        }
      }

      :deep(.grammar-rules-container) {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
        margin-top: 6px;
      }

      :deep(.grammar-rule-badge) {
        max-width: 100%;
        padding: 2px 8px;
        border: 1px solid var(--border-secondary-color);
        border-radius: 6px;
        background: var(--bg-secondary-color);
        color: var(--fg-secondary-color);
        font-size: 0.8rem;
        line-height: 1.45;
        cursor: pointer;
        user-select: none;

        &:hover {
          color: var(--fg-accent-color);
          border-color: currentColor;
        }
      }

      :deep(.split-translation) {
        display: block;

        &.is-blurred {
          filter: blur(5px);
          cursor: pointer;
          user-select: none;
          opacity: 0.7;
          transition:
            filter 0.2s,
            opacity 0.2s;
          &:hover {
            opacity: 1;
          }
        }
      }
    }
  }
}

.manga-page-wrapper {
  position: relative;
  display: inline-block;
  max-width: 100%;
  z-index: 1;

  & ::selection {
    background-color: var(--bg-accent-overlay-color);
  }
}

.manga-image {
  max-width: 100%;
  max-height: max(
    180px,
    calc(
      100dvh - var(--manga-top) - var(--manga-toolbar-height) - var(--manga-footer-height) - env(
          safe-area-inset-bottom,
          0px
        )
    )
  );
  display: block;
  object-fit: contain;
  border-radius: 4px;
  pointer-events: none;
}

.ocr-overlay {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.ocr-bubble {
  border: none;
  padding: 0;
  background: transparent;
  &:focus-visible {
    outline: 3px solid var(--fg-accent-color);
  }
  position: absolute;
  pointer-events: auto;
  cursor: pointer;

  &::before {
    content: '';
    position: absolute;
    inset: -12px;
    border-radius: 12px;
    background-color: transparent;
    border: 2px solid transparent;
    transition: all 0.2s ease;
    z-index: 1;
  }

  &.has-highlight::before {
    background-color: var(--hl-bg) !important;
    border-color: var(--hl-border) !important;
  }

  &.mode-hover {
    .bubble-text-preview {
      position: absolute;
      inset: 0;
      z-index: 2;
      opacity: 0;
      color: var(--fg-primary-color);
      font-size: 0.95rem;
      font-weight: 600;
      text-align: center;
      word-break: break-all;
      transition: opacity 0.2s ease;

      display: flex;
      flex-wrap: wrap;
      align-content: center;
      justify-content: center;

      text-shadow:
        -1px -1px 0 var(--bg-primary-color),
        1px -1px 0 var(--bg-primary-color),
        -1px 1px 0 var(--bg-primary-color),
        1px 1px 0 var(--bg-primary-color);

      :deep(.sentence) {
        display: inline;
        cursor: pointer;
        border-radius: 4px;
        transition: background-color 0.2s ease;

        &:hover {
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
          &:hover {
            background-color: transparent;
            color: inherit;
          }
        }

        &.is-active {
          background-color: var(--fg-accent-color);
          color: var(--bg-primary-color);
          -webkit-text-stroke: 0.03em currentColor;
          paint-order: stroke fill;
          text-shadow: none;
        }
      }
    }

    &:hover {
      &::before {
        background-color: rgba(var(--bg-accent-color-rgb, 201, 117, 222), 0.4);
        backdrop-filter: blur(4px) brightness(1.2);
      }
      .bubble-text-preview {
        opacity: 1;
      }
    }
  }

  &.mode-popover {
    &.is-active::before {
      border-color: var(--fg-accent-color);
      background-color: rgba(var(--bg-accent-color-rgb, 201, 117, 222), 0.2);
    }
  }
}

.bubble-number-outer {
  position: absolute;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.65);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.25);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  font-size: 0.8rem;
  z-index: 10;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
  pointer-events: none;
  transform: translate(-50%, -50%);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
  transition: all 0.2s ease;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.25s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.fade-in-only-enter-active {
  transition: opacity 0.25s ease-out;
}
.fade-in-only-enter-from {
  opacity: 0;
}
.fade-in-only-leave-active {
  transition: none !important;
  display: none !important;
}
.fade-in-only-leave-to {
  opacity: 0;
}
</style>
