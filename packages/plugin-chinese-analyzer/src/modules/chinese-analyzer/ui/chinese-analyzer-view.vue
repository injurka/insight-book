<script setup lang="ts">
import type { AnalysisHistoryItem, LexemeToken } from '../model'
import { AlternativesSection, AnalyzerHeader, GrammarPatternsSection, SentenceSwitcher, UsagePragmaticsCard } from '@injurka/insight-book-analyzer-core'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { KitAlert } from '~/02.kit'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitActivityLoader } from '~/02.kit/molecules/kit-activity-loader/ui'
import { useAnalyzerTts } from '../composables/use-analyzer-tts'
import { useSentenceAnalyzer } from '../composables/use-sentence-analyzer'
import AnalyzerHeroInput from './partials/analyzer-hero-input.vue'
import AnalyzerHistoryDrawer from './partials/analyzer-history-drawer.vue'
import CachedChineseEntry from './partials/cached-chinese-entry.vue'
import NodeInspectorPanel from './partials/node-inspector-panel.vue'
import PhoneticsToneFlowCard from './partials/phonetics-tone-flow-card.vue'
import SentenceInteractiveCanvas from './partials/sentence-interactive-canvas.vue'
import SentenceOverviewCard from './partials/sentence-overview-card.vue'

interface Props {
  initialSentence?: string
}

const props = defineProps<Props>()

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const analyzer = useSentenceAnalyzer()
const tts = useAnalyzerTts()
const page = useTemplateRef<HTMLElement>('pageRef')

const { currentAnalysis, viewAnalysis } = analyzer
const isHistoryOpen = ref(false)

const loadingAudioText = computed(() => tts.isLoadingAudio.value ? tts.activeText.value : null)
const switcherTabs = computed(() => analyzer.sentenceTabs.value.map(tab => ({
  index: tab.index,
  order: tab.order,
  label: tab.hanzi,
})))
const grammarPatterns = computed(() => (viewAnalysis.value?.grammarPatterns ?? []).map(pat => ({
  ...pat,
  examples: pat.examples.map(ex => ({
    displayText: ex.hanzi,
    speakText: ex.hanzi,
    subtext: ex.pinyin,
    translation: ex.translation,
  })),
})))
const alternativeItems = computed(() => (viewAnalysis.value?.alternatives ?? []).map(alt => ({
  register: alt.register,
  displayText: alt.hanzi,
  speakText: alt.hanzi,
  topSubtext: alt.pinyin,
  translation: alt.translation,
  nuance: alt.nuance,
})))
const cachePreviewText = computed(() => {
  if (analyzer.detectedLanguage.value !== 'zh')
    return ''

  const input = analyzer.queryInput.value.trim()
  const analysis = currentAnalysis.value?.sentence

  return input === analysis?.originalInput || input === analysis?.hanzi ? '' : input
})

function onSelectTokenFromOverview(token: LexemeToken): void {
  analyzer.selectNode({ kind: 'token', token })
}
async function scrollToPageStart(): Promise<void> {
  await nextTick()
  page.value?.scrollIntoView({ block: 'start' })
}
function onSelectHistoryItem(item: AnalysisHistoryItem): void {
  analyzer.loadFromHistory(item.analysis, item.query)
  void scrollToPageStart()
}
async function analyzeAndScroll(text?: string): Promise<void> {
  const pending = analyzer.analyzeSentence(text)

  if (analyzer.isAnalyzing.value)
    await scrollToPageStart()

  if (await pending)
    await scrollToPageStart()
}

onMounted(() => {
  const initialQuery = props.initialSentence ?? (typeof route?.query?.q === 'string' ? route.query.q.trim() : '')

  if (initialQuery) {
    void analyzeAndScroll(initialQuery)
  }
})
onUnmounted(() => {
  tts.stopAudio()
})
</script>

<template>
  <div ref="pageRef" class="chinese-analyzer-page" :class="{ 'is-embedded': props.initialSentence !== undefined }">
    <!-- Top Page Header -->
    <AnalyzerHeader v-if="props.initialSentence === undefined" :title="t('plugins.chinese-analyzer.pageTitle')">
      <template #back>
        <KitBtn
          icon="mdi:arrow-left"
          :aria-label="t('plugins.chinese-analyzer.back')"
          variant="text"
          @click="router.back()"
        />
      </template>
      <KitBtn
        size="sm"
        variant="tonal"
        icon="mdi:history"
        :aria-label="t('plugins.chinese-analyzer.historyBtn')"
        @click="isHistoryOpen = true"
      >
        <span class="history-label">{{ t('plugins.chinese-analyzer.historyBtn') }}</span>
        <span v-if="analyzer.history.historyItems.value.length">{{ analyzer.history.historyItems.value.length }}</span>
      </KitBtn>
    </AnalyzerHeader>
    <AnalyzerHeroInput
      v-if="props.initialSentence === undefined"
      v-model="analyzer.queryInput.value"
      :is-analyzing="analyzer.isAnalyzing.value"
      :detected-language="analyzer.detectedLanguage.value"
      @analyze="analyzeAndScroll"
    >
      <template v-if="cachePreviewText" #lookup>
        <CachedChineseEntry :text="cachePreviewText" compact />
      </template>
    </AnalyzerHeroInput>

    <KitActivityLoader
      v-if="analyzer.isAnalyzing.value"
      icon="mdi:translate"
      :title="t('plugins.chinese-analyzer.loadingTitle')"
      :description="t('plugins.chinese-analyzer.loadingDescription')"
    />

    <!-- Error Alert -->
    <KitAlert v-if="analyzer.errorMessage.value" variant="error">
      {{ analyzer.errorMessage.value }}
      <KitBtn
        size="sm"
        variant="text"
        prepend-icon="mdi:refresh"
        @click="analyzeAndScroll()"
      >
        {{ t('plugins.chinese-analyzer.retryBtn') }}
      </KitBtn>
    </KitAlert>
    <!-- Main Analysis Content -->
    <div v-if="viewAnalysis" v-show="!analyzer.isAnalyzing.value" class="analysis-content">
      <!-- 0. Sentence Switcher (only for multi-sentence input) -->
      <SentenceSwitcher
        v-if="switcherTabs.length > 0"
        :model-value="analyzer.activeSentenceIndex.value"
        :tabs="switcherTabs"
        i18n-prefix="plugins.chinese-analyzer"
        @update:model-value="analyzer.focusSentence"
      />

      <!-- 1. Sentence Overview & Ruby Ribbon -->
      <SentenceOverviewCard
        :sentence="viewAnalysis.sentence"
        :tokens="viewAnalysis.tokens"
        :selected-node="analyzer.selectedNode.value"
        :is-playing-audio="tts.activeText.value === viewAnalysis.sentence.hanzi.trim() && tts.isPlaying.value"
        :loading-audio-text="loadingAudioText"
        @select-token="onSelectTokenFromOverview"
        @speak="tts.speakChinese"
      />

      <!-- 2. Interactive Canvas + Deep Node Inspector Split -->
      <div class="canvas-inspector-layout analysis-section-divider">
        <div class="canvas-col">
          <SentenceInteractiveCanvas
            v-model:view-mode="analyzer.canvasViewMode.value"
            :analysis="viewAnalysis"
            :selected-node="analyzer.selectedNode.value"
            :expanded-token-ids="analyzer.expandedTokenIds.value"
            :are-all-tokens-expanded="analyzer.areAllTokensExpanded.value"
            @select-node="analyzer.selectNode"
            @toggle-token-expand="analyzer.toggleTokenExpand"
            @toggle-expand-all="analyzer.toggleExpandAllTokens"
            @speak="tts.speakChinese"
          />
        </div>

        <div class="inspector-col">
          <NodeInspectorPanel
            :selected-node="analyzer.selectedNode.value"
            :all-tokens="viewAnalysis.tokens"
            :loading-audio-text="loadingAudioText"
            @select-node="analyzer.selectNode"
            @speak="tts.speakChinese"
            @analyze-query="analyzeAndScroll"
          />
        </div>
      </div>

      <!-- 3. Phonetics, Rhythm & Visual Pitch Contour -->
      <PhoneticsToneFlowCard
        class="analysis-section-divider"
        :phonetics="viewAnalysis.phonetics"
        :hanzi="viewAnalysis.sentence.hanzi"
        :loading-audio-text="loadingAudioText"
        @speak="tts.speakChinese"
      />

      <!-- 4. Grammar Patterns & Constructions -->
      <GrammarPatternsSection
        v-if="grammarPatterns.length > 0"
        class="analysis-section-divider"
        :patterns="grammarPatterns"
        i18n-prefix="plugins.chinese-analyzer"
        :loading-audio-text="loadingAudioText"
        @speak="tts.speakChinese"
        @analyze-query="analyzeAndScroll"
      />

      <!-- 5. Pragmatics & Usage Context + 6. Alternatives -->
      <UsagePragmaticsCard
        class="analysis-section-divider"
        :usage-context="viewAnalysis.usageContext"
        i18n-prefix="plugins.chinese-analyzer"
      />

      <AlternativesSection
        v-if="alternativeItems.length > 0"
        class="analysis-section-divider"
        :alternatives="alternativeItems"
        i18n-prefix="plugins.chinese-analyzer"
        :loading-audio-text="loadingAudioText"
        @speak="tts.speakChinese"
        @analyze-variant="analyzeAndScroll"
      />
    </div>

    <p v-if="tts.isAudioUnavailable.value" role="status" class="audio-cache-status">
      {{ t('plugins.chinese-analyzer.audioUnavailable') }}
    </p>

    <!-- History Modal -->
    <AnalyzerHistoryDrawer
      v-if="props.initialSentence === undefined"
      v-model:visible="isHistoryOpen"
      :items="analyzer.history.historyItems.value"
      :active-hanzi="currentAnalysis?.sentence.hanzi ?? ''"
      @select="onSelectHistoryItem"
      @remove="analyzer.history.removeHistoryItem"
      @clear="analyzer.history.clearHistory"
    />
  </div>
</template>

<style lang="scss" scoped>
.chinese-analyzer-page.is-embedded {
  padding: 0;
}

.audio-cache-status {
  position: fixed;
  z-index: 1201;
  inset-inline: 16px;
  bottom: calc(16px + var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)));
  width: fit-content;
  max-width: min(30rem, calc(100% - 32px));
  margin: 0 auto;
  padding: 10px 14px;
  border: 1px solid var(--border-primary-color);
  border-radius: 12px;
  background: var(--bg-secondary-color);
  color: var(--fg-primary-color);
  font-size: 0.875rem;
  text-align: center;
  pointer-events: none;
}

.chinese-analyzer-page {
  max-width: 1360px;
  width: 100%;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 22px;
  box-sizing: border-box;
  padding-left: var(--analyzer-padding-left);
  padding-right: var(--analyzer-padding-right);
  padding-top: calc(16px + var(--safe-area-top, env(safe-area-inset-top, 0px)));
  padding-bottom: calc(44px + var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)));
  --analyzer-padding-left: max(18px, env(safe-area-inset-left, 0px));
  --analyzer-padding-right: max(18px, env(safe-area-inset-right, 0px));

  @include media-down(md) {
    gap: 16px;
    --analyzer-padding-left: max(12px, env(safe-area-inset-left, 0px));
    --analyzer-padding-right: max(12px, env(safe-area-inset-right, 0px));
  }

  @include media-down(sm) {
    gap: 14px;
    padding-top: calc(10px + var(--safe-area-top, env(safe-area-inset-top, 0px)));
    padding-bottom: calc(28px + var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)));
    --analyzer-padding-left: max(10px, env(safe-area-inset-left, 0px));
    --analyzer-padding-right: max(10px, env(safe-area-inset-right, 0px));
  }
}

@media (max-width: 560px) {
  .history-label {
    display: none;
  }
}

.analysis-content {
  display: flex;
  flex-direction: column;
  --analysis-section-gap: 22px;

  gap: var(--analysis-section-gap);

  @include media-down(sm) {
    --analysis-section-gap: 16px;
  }
}

.canvas-inspector-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 390px;
  gap: 20px;
  align-items: start;

  @include media-down(lg) {
    grid-template-columns: minmax(0, 1fr);
  }

  @include media-down(sm) {
    gap: 14px;
  }
}

.inspector-col {
  min-width: 0;
  position: sticky;
  top: 16px;

  @include media-down(lg) {
    position: static;
  }
}

.analysis-section-divider {
  @include analyzer-section-divider;
}
</style>
