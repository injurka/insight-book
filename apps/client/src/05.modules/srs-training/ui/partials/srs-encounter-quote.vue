<script setup lang="ts">
import type { UserDictItem } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { computed, onBeforeUnmount, onDeactivated, useTemplateRef, watch } from 'vue'
import { useAnalysisStore } from '~/01.shared/store/analysis/analysis.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { useTextSelection } from '~/04.features/analysis'
import { SentenceAnalysis, WordPopover } from '~/05.modules/analysis'
import { segmentEncounter } from '../../lib/segment-encounter'

interface Props {
  card: UserDictItem
}

const props = defineProps<Props>()

const analysisStore = useAnalysisStore()
const settings = useGlobalSettingsStore()
const quoteElement = useTemplateRef<HTMLElement>('quote')

const encounter = computed(() => props.card.encounters?.[0])
const sentence = computed(() => encounter.value?.sentence ?? '')
const source = computed(() => ({
  bookId: encounter.value?.bookId ?? 0,
  language: normalizeLanguageCode(props.card.language),
}))

const { onPointerDown, onPointerUp, onWordClick } = useTextSelection({
  suppressClickAfterLongPress: true,
  getSource: () => source.value,
})

const canAnalyze = computed(() => source.value.language && source.value.language !== normalizeLanguageCode(settings.appLanguage))
const segments = computed(() => segmentEncounter(sentence.value, props.card.word, source.value.language))

watch(sentence, closeAnalysis)

function closeAnalysis() {
  onPointerUp()

  if (analysisStore.wordPopover?.target && quoteElement.value?.contains(analysisStore.wordPopover.target))
    analysisStore.closePopover()

  if (analysisStore.sidebarOpen)
    analysisStore.closeSentenceAnalysis()
}

onDeactivated(closeAnalysis)
onBeforeUnmount(closeAnalysis)
</script>

<template>
  <div
    v-if="sentence"
    ref="quote"
    class="encounter-quote"
    @click.stop
  >
    <Icon icon="mdi:format-quote-close" class="quote-icon" aria-hidden="true" />
    <span
      class="sentence quote-text"
      :data-raw-sent="encodeURIComponent(sentence)"
      @click="canAnalyze && onWordClick($event)"
      @pointerdown="canAnalyze && onPointerDown($event)"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @pointerleave="onPointerUp"
      @contextmenu="canAnalyze && $event.preventDefault()"
    >
      <template v-for="(segment, index) in segments" :key="index">
        <button
          v-if="canAnalyze && segment.isWordLike"
          type="button"
          class="word quote-word"
          :class="{ 'is-match': segment.isMatch }"
          :data-word="encodeURIComponent(segment.text)"
          data-pos="unknown"
          :data-sent-id="props.card.id"
          :data-token-idx="index"
        >{{ segment.text }}</button><mark v-else-if="segment.isMatch" class="is-match">{{ segment.text }}</mark><template v-else>{{ segment.text }}</template>
      </template>
    </span>

    <WordPopover v-if="canAnalyze" />
    <SentenceAnalysis v-if="canAnalyze" :source="source" hide-quote-actions />
  </div>
</template>

<style lang="scss" scoped>
.encounter-quote {
  display: flex;
  gap: 12px;
  padding: 12px 16px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 8px;
  background: var(--bg-secondary-color);
  color: var(--fg-secondary-color);
  font-size: 0.95rem;
  line-height: 1.5;
  text-align: start;
  width: 100%;
  box-sizing: border-box;
}

.quote-icon {
  flex-shrink: 0;
  color: var(--fg-muted-color);
  font-size: 1.5rem;
}

.quote-text {
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.quote-word {
  display: inline;
  padding: 0;
  margin: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  user-select: none;
  -webkit-touch-callout: none;

  &:hover,
  &:focus-visible {
    color: var(--fg-accent-color);
    text-decoration: underline;
  }
}

.is-match {
  border-radius: 3px;
  background: rgba(var(--fg-accent-color-rgb), 0.18);
  color: var(--fg-primary-color);
  font-weight: 700;
}
</style>
