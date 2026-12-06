<script setup lang="ts">
import type { LlmAnalysisDomain, WordAnalysisFeedbackReason, WordAnalysisFeedbackState, WordAnalysisFeedbackTarget, WordAnalysisVote } from '@injurka/insight-book-contracts'
import { Icon } from '@iconify/vue'
import { onClickOutside } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useRepos } from '~/00.plugins/di'
import { useToast } from '~/01.shared/composables/use-toast'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import WordAnalysisRatingReasons from './word-analysis-rating-reasons.vue'

interface Props {
  word: string
  language: string
  targetLanguage: string
  analysis: LlmAnalysisDomain
}

const props = defineProps<Props>()

const { t } = useI18n()
const { analysis: repository } = useRepos()
const toast = useToast()
const root = useTemplateRef<HTMLElement>('root')
const panelId = useId()

const panel = ref<'votes' | 'reasons'>()
const isSaving = ref(false)
const vote = ref<WordAnalysisVote | null>(null)
const reason = ref<WordAnalysisFeedbackReason | null>(null)
const target = shallowRef<WordAnalysisFeedbackTarget>()
const status = ref<'loading' | 'ready' | 'unavailable' | 'error'>('loading')
const options = [
  { value: 'up', icon: 'mdi:thumb-up', label: 'analysis.wordAnalysisVoteUp' },
  { value: 'down', icon: 'mdi:thumb-down', label: 'analysis.wordAnalysisVoteDown' },
] as const
let lookup: AbortController | undefined

const selected = computed(() => options.find(option => option.value === vote.value))

watch(() => [props.word, props.language, props.targetLanguage, props.analysis], loadVote, { immediate: true })

async function loadVote() {
  lookup?.abort()
  const controller = new AbortController()
  lookup = controller
  status.value = 'loading'
  panel.value = undefined
  target.value = undefined
  vote.value = null
  reason.value = null

  try {
    const result = await repository.getWordAnalysisVote({
      word: props.word,
      language: props.language,
      targetLanguage: props.targetLanguage,
    }, props.analysis, controller.signal)

    if (controller.signal.aborted)
      return

    target.value = result.target
    applyVoteState(result.state)
  }
  catch {
    if (!controller.signal.aborted)
      status.value = 'error'
  }
}
function closePanel() {
  panel.value = undefined
  root.value?.querySelector('button')?.focus()
}
function handleEscape(event: KeyboardEvent) {
  if (!panel.value)
    return

  event.stopPropagation()
  closePanel()
}
function togglePanel() {
  if (panel.value) {
    closePanel()

    return
  }

  if (status.value === 'error')
    void loadVote()

  panel.value = 'votes'
}

async function selectVote(value: WordAnalysisVote) {
  const submittedTarget = target.value

  if (isSaving.value || status.value !== 'ready' || !submittedTarget)
    return

  const next = vote.value === value ? null : value

  if (next === 'down')
    panel.value = 'reasons'
  else
    closePanel()

  const saved = await saveFeedback(submittedTarget, () => repository.setWordAnalysisVote(submittedTarget, next))

  if (!saved && target.value === submittedTarget && panel.value === 'reasons')
    closePanel()
}

async function selectReason(value: WordAnalysisFeedbackReason | null) {
  const submittedTarget = target.value

  if (isSaving.value || vote.value !== 'down' || !submittedTarget)
    return

  const saved = await saveFeedback(submittedTarget, () => repository.setWordAnalysisReason(submittedTarget, value))

  if (saved && panel.value === 'reasons')
    closePanel()
}

async function saveFeedback(submittedTarget: WordAnalysisFeedbackTarget, send: () => Promise<WordAnalysisFeedbackState>) {
  const isCurrentTarget = () => !lookup?.signal.aborted && target.value === submittedTarget
  isSaving.value = true

  try {
    const state = await send()

    if (!isCurrentTarget())
      return false

    applyVoteState(state)

    if (!state.available)
      toast.warn(t('analysis.wordAnalysisVoteUnavailable'))

    return state.available
  }
  catch {
    if (isCurrentTarget())
      toast.error(t('analysis.wordAnalysisVoteError'))

    return false
  }
  finally {
    isSaving.value = false
  }
}

function applyVoteState(state: WordAnalysisFeedbackState) {
  status.value = state.available ? 'ready' : 'unavailable'
  vote.value = state.available ? state.vote : null
  reason.value = state.available && state.vote === 'down' ? state.reason ?? null : null
}

onClickOutside(root, () => {
  panel.value = undefined
})
onScopeDispose(() => lookup?.abort())
</script>

<template>
  <div ref="root" class="rating" @keydown.esc="handleEscape">
    <KitBtn
      class="rating-trigger"
      :class="{ 'rating-trigger--voted': selected }"
      :icon="selected?.icon ?? 'mdi:thumbs-up-down-outline'"
      size="xs"
      variant="text"
      :aria-label="selected ? t('analysis.wordAnalysisVoteSelected', { vote: t(selected.label) }) : t('analysis.wordAnalysisVote')"
      :title="t('analysis.wordAnalysisVote')"
      :aria-expanded="Boolean(panel)"
      :aria-controls="panelId"
      @click.stop="togglePanel"
    />
    <Transition name="rating-panel">
      <div
        v-if="panel"
        :id="panelId"
        class="rating-panel"
        :class="{ 'rating-panel--reasons': panel === 'reasons', 'rating-panel--has-reason': panel === 'votes' && vote === 'down' }"
        role="group"
        :aria-label="t('analysis.wordAnalysisVote')"
      >
        <WordAnalysisRatingReasons
          v-if="panel === 'reasons'"
          :reason="reason"
          :saving="isSaving"
          @select="selectReason"
          @close="closePanel"
        />
        <template v-else-if="status === 'ready' || status === 'loading'">
          <button
            v-for="option in options"
            :key="option.value"
            type="button"
            :aria-pressed="vote === option.value"
            :disabled="status === 'loading' || isSaving"
            @click.stop="selectVote(option.value)"
          >
            <Icon :icon="option.icon" aria-hidden="true" />
            {{ t(option.label) }}
          </button>
          <button
            v-if="vote === 'down'"
            class="edit-reason"
            type="button"
            :disabled="isSaving"
            @click.stop="panel = 'reasons'"
          >
            {{ t('analysis.wordAnalysisReasonEdit') }}
          </button>
        </template>
        <span v-else class="rating-status" role="status">
          {{ t(status === 'unavailable' ? 'analysis.wordAnalysisVoteUnavailable' : 'analysis.wordAnalysisVoteError') }}
        </span>
      </div>
    </Transition>
  </div>
</template>

<style scoped lang="scss">
.rating {
  position: relative;

  &:has(.rating-panel--reasons) {
    display: contents;
  }
}

.rating-trigger--voted {
  color: var(--fg-accent-color);
}

.rating-panel {
  position: absolute;
  z-index: 3;
  inset-inline-end: 0;
  bottom: calc(100% + 6px);
  display: flex;
  gap: 2px;
  width: max-content;
  max-width: 214px;
  padding: 2px;
  border: 1px solid var(--border-primary-color);
  border-radius: 18px;
  background: var(--bg-secondary-color);
  box-shadow: 0 4px 16px rgb(0 0 0 / 18%);
  transform-origin: calc(100% - 14px) 100%;

  :deep(button) {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 0 7px;
    border: 0;
    border-radius: 14px;
    background: transparent;
    color: var(--fg-primary-color);
    cursor: pointer;
    font: inherit;
    font-size: 0.75rem;
    white-space: nowrap;

    svg {
      font-size: 0.875rem;
    }

    &[aria-pressed='true'] {
      background: var(--bg-hover-color);
      color: var(--fg-accent-color);
    }

    &:disabled {
      cursor: wait;
      opacity: 0.6;
    }

    &:focus-visible {
      outline: 2px solid var(--fg-accent-color);
      outline-offset: -2px;
    }

    @media (hover: hover) {
      &:hover:not(:disabled) {
        background: var(--bg-hover-color);
      }
    }
  }
}

.rating-panel--reasons {
  position: static;
  display: block;
  order: 1;
  flex-basis: 100%;
  max-width: none;
  margin-top: 6px;
  border-radius: 10px;
  box-shadow: none;

  :deep(button) {
    min-height: 34px;
    text-align: start;
    white-space: normal;
  }
}

.rating-panel--has-reason {
  display: grid;
  grid-template-columns: repeat(2, 1fr);

  .edit-reason {
    grid-column: 1 / -1;
    justify-content: center;
  }
}

.rating-status {
  padding: 8px 10px;
  font-size: 0.75rem;
}

.rating-panel-enter-active {
  transition:
    transform 230ms cubic-bezier(0.2, 0.8, 0.32, 1.18),
    opacity 135ms ease-out;
}

.rating-panel-leave-active {
  pointer-events: none;
  transition:
    transform 145ms ease-in,
    opacity 120ms ease-in;
}

.rating-panel-enter-from,
.rating-panel-leave-to {
  transform: translateY(7px) scale(0.8);
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .rating-panel-enter-active,
  .rating-panel-leave-active {
    transition: opacity 100ms linear;
  }

  .rating-panel-enter-from,
  .rating-panel-leave-to {
    transform: none;
  }
}
</style>
