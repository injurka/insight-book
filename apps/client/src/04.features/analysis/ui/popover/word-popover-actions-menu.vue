<script setup lang="ts">
import type { WordAnalysisFeedbackReason, WordAnalysisVote } from '@injurka/insight-book-contracts'
import type { WordPopoverActionProps } from '@injurka/insight-book-plugin-api'
import type { WordPopoverData } from '~/01.shared/store/analysis/analysis.store'
import { Icon } from '@iconify/vue'
import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { KitErrorBoundary } from '@injurka/insight-book-ui-kit'
import { useI18n } from 'vue-i18n'
import { pluginManager } from '~/00.plugins/plugin-manager'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitDropdown } from '~/02.kit/molecules/kit-dropdown/ui'
import { KitTooltip } from '~/02.kit/molecules/kit-tooltip/ui'
import { useWordAnalysisRating } from '../../composables/use-word-analysis-rating'
import WordAnalysisRatingReasons from './word-analysis-rating-reasons.vue'
import WordAnalysisRating from './word-analysis-rating.vue'

interface Props {
  popover: WordPopoverData
  language: string
  reasonHost: HTMLElement | null
  isRegenerating: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{
  aiExamples: []
  freeQuestion: []
  regenerate: []
  closePopover: []
}>()

const { t, locale } = useI18n()
const authStore = useAuthStore()
const networkStore = useNetworkStore()
const triggerHost = useTemplateRef<HTMLElement>('triggerHost')
const reasonPanelId = useId()

const isMenuOpen = ref(false)

const isAdmin = computed(() => authStore.user?.role === 'admin')
const ratingSource = computed(() => {
  if (!authStore.user || networkStore.effectiveOffline)
    return null

  if (!props.popover.aiData?.translation.trim() || !props.popover.analysisLanguages)
    return null

  return {
    userId: authStore.user.id,
    word: props.popover.word,
    language: props.popover.analysisLanguages.language,
    targetLanguage: props.popover.analysisLanguages.targetLanguage,
    analysis: props.popover.aiData,
  }
})

const rating = useWordAnalysisRating(() => ratingSource.value)

const canRate = computed(() => Boolean(ratingSource.value))
const pluginWidgets = computed(() => {
  const interfaceLanguage = normalizeLanguageCode(locale.value)
  const wordLanguage = normalizeLanguageCode(props.language)

  return pluginManager.getWidgets('word-popover:actions').filter(({ props: widgetProps }) => {
    const matchesBookLanguage = !widgetProps?.bookLanguage
      || normalizeLanguageCode(String(widgetProps.bookLanguage)) === wordLanguage
    const matchesInterfaceLanguage = !Array.isArray(widgetProps?.interfaceLanguages)
      || widgetProps.interfaceLanguages.includes(interfaceLanguage)

    return matchesBookLanguage && matchesInterfaceLanguage
  })
})
const hasOpenOverlay = computed(() => isMenuOpen.value || rating.isReasonsOpen.value)

defineExpose({
  hasOpenOverlay,
  closeOverlay,
})

watch(isMenuOpen, (open) => {
  if (open)
    rating.retryIfError()
})
watch(() => props.popover.word, () => {
  isMenuOpen.value = false
})

function focusTrigger() {
  triggerHost.value?.querySelector('button')?.focus()
}
function closeMenu() {
  isMenuOpen.value = false
}
function closeOverlay() {
  if (isMenuOpen.value) {
    isMenuOpen.value = false
    focusTrigger()

    return true
  }

  if (rating.isReasonsOpen.value) {
    rating.closeReasons()
    focusTrigger()

    return true
  }

  return false
}
function getPluginActionProps(widgetProps?: Record<string, unknown>): Record<string, unknown> & WordPopoverActionProps {
  return {
    ...widgetProps,
    word: props.popover.word,
    transcription: props.popover.transcription,
    translation: props.popover.translation,
    pos: props.popover.pos,
    language: props.language,
    contextSentence: props.popover.contextSentence,
    isSaved: props.popover.isSaved,
    closeMenu,
    closePopover: () => emit('closePopover'),
  }
}
function handleAiExamples() {
  isMenuOpen.value = false
  emit('aiExamples')
}
function handleFreeQuestion() {
  isMenuOpen.value = false
  emit('freeQuestion')
}
function handleRegenerate() {
  isMenuOpen.value = false
  emit('regenerate')
}
function handleVote(value: WordAnalysisVote) {
  const willOpenReasons = rating.vote.value !== value && value === 'down'
  isMenuOpen.value = false

  if (!willOpenReasons)
    focusTrigger()

  void rating.selectVote(value)
}
function handleEditReason() {
  isMenuOpen.value = false
  rating.openReasons()
}
async function handleSelectReason(value: WordAnalysisFeedbackReason | null) {
  const saved = await rating.selectReason(value)

  if (saved)
    focusTrigger()
}
function handleCloseReasons() {
  rating.closeReasons()
  focusTrigger()
}
function handleReasonsEscape(event: KeyboardEvent) {
  if (!rating.isReasonsOpen.value)
    return

  event.stopPropagation()
  handleCloseReasons()
}
</script>

<template>
  <div ref="triggerHost" class="word-popover-actions-menu">
    <KitDropdown
      v-model="isMenuOpen"
      placement="top-end"
      width="248px"
      :close-on-content-click="false"
    >
      <template #activator="{ props: { isOpen, toggle } }">
        <KitTooltip :text="t('analysis.moreActions')" placement="bottom-end">
          <KitBtn
            icon="mdi:dots-vertical"
            size="xs"
            variant="text"
            :aria-label="t('analysis.moreActions')"
            :aria-expanded="isOpen"
            aria-haspopup="menu"
            :class="{ 'is-active-menu': isOpen }"
            @click.stop="toggle()"
          />
        </KitTooltip>
      </template>

      <div class="word-popover-menu" role="menu" @click.stop>
        <div class="menu-section">
          <button
            type="button"
            class="menu-item"
            role="menuitem"
            @click.stop="handleAiExamples"
          >
            <Icon icon="mdi:text-box-search-outline" aria-hidden="true" />
            <span>{{ t('analysis.aiContextAndExamples') }}</span>
          </button>

          <button
            type="button"
            class="menu-item"
            role="menuitem"
            @click.stop="handleFreeQuestion"
          >
            <Icon icon="mdi:robot-outline" aria-hidden="true" />
            <span>{{ t('dictionary.aiFreeQuestion') }}</span>
          </button>
        </div>

        <template v-if="pluginWidgets.length">
          <div class="menu-divider" role="separator" />
          <div class="menu-section menu-section--plugins">
            <KitErrorBoundary
              v-for="widget in pluginWidgets"
              :key="JSON.stringify([widget.pluginId, widget.id])"
              :label="widget.pluginId"
              compact
            >
              <component
                :is="widget.component"
                v-bind="getPluginActionProps(widget.props)"
              />
            </KitErrorBoundary>
          </div>
        </template>

        <template v-if="isAdmin">
          <div class="menu-divider" role="separator" />
          <div class="menu-section">
            <button
              type="button"
              class="menu-item"
              role="menuitem"
              :disabled="popover.isLoading || isRegenerating"
              @click.stop="handleRegenerate"
            >
              <Icon
                icon="mdi:refresh"
                :class="{ 'spin-animation': isRegenerating }"
                aria-hidden="true"
              />
              <span>{{ t('analysis.regenerateWordAnalysis') }}</span>
            </button>
          </div>
        </template>

        <template v-if="canRate">
          <div class="menu-divider" role="separator" />
          <WordAnalysisRating
            :status="rating.status.value"
            :vote="rating.vote.value"
            :is-saving="rating.isSaving.value"
            @vote="handleVote"
            @edit-reason="handleEditReason"
          />
        </template>
      </div>
    </KitDropdown>

    <Teleport v-if="reasonHost && rating.isReasonsOpen.value" :to="reasonHost">
      <WordAnalysisRatingReasons
        :id="reasonPanelId"
        :reason="rating.reason.value"
        :saving="rating.isSaving.value"
        @keydown.esc="handleReasonsEscape"
        @select="handleSelectReason"
        @close="handleCloseReasons"
      />
    </Teleport>
  </div>
</template>

<style scoped lang="scss">
.word-popover-actions-menu {
  display: inline-flex;
  align-items: center;
}

.is-active-menu {
  background-color: var(--bg-hover-color);

  :deep(.kit-btn-icon) {
    color: var(--fg-accent-color) !important;
  }
}

.word-popover-menu {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.menu-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.menu-divider {
  height: 1px;
  margin: 4px 6px;
  background-color: var(--border-primary-color);
}

.menu-item,
.menu-section--plugins :deep(.word-popover-menu-item) {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 34px;
  padding: 7px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--fg-primary-color);
  font-family: inherit;
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    color 0.18s ease;

  svg {
    flex-shrink: 0;
    font-size: 1.15rem;
    color: var(--fg-secondary-color);
    transition: color 0.18s ease;
  }

  &:focus-visible {
    outline: 2px solid var(--fg-accent-color);
    outline-offset: -2px;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background-color: var(--bg-hover-color);
      color: var(--fg-accent-color);

      svg {
        color: var(--fg-accent-color);
      }
    }
  }
}

.spin-animation {
  animation: word-popover-spin 1s linear infinite;
}

@keyframes word-popover-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
</style>
