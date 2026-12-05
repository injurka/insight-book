<script setup lang="ts">
import type { LlmAnalysisDomain, WordAnalysisFeedbackState, WordAnalysisFeedbackTarget, WordAnalysisVote } from '@injurka/insight-book-contracts'
import { Icon } from '@iconify/vue'
import { onClickOutside } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useRepos } from '~/00.plugins/di'
import { useToast } from '~/01.shared/composables/use-toast'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'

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

const isOpen = ref(false)
const isSaving = ref(false)
const vote = ref<WordAnalysisVote | null>(null)
const target = shallowRef<WordAnalysisFeedbackTarget>()
const status = ref<'loading' | 'ready' | 'unavailable' | 'error'>('loading')
const options = [
  { value: 'up', icon: 'mdi:thumb-up', label: 'analysis.wordAnalysisVoteUp' },
  { value: 'down', icon: 'mdi:thumb-down', label: 'analysis.wordAnalysisVoteDown' },
] as const
let lookup: AbortController | undefined

const selected = computed(() => options.find(option => option.value === vote.value))

watch(() => props.analysis, loadVote, { immediate: true })

async function loadVote() {
  lookup?.abort()
  const controller = new AbortController()
  lookup = controller
  status.value = 'loading'
  target.value = undefined
  vote.value = null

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
  isOpen.value = false
  root.value?.querySelector('button')?.focus()
}
function handleEscape(event: KeyboardEvent) {
  if (!isOpen.value)
    return

  event.stopPropagation()
  closePanel()
}
function togglePanel() {
  isOpen.value = !isOpen.value

  if (isOpen.value && status.value === 'error')
    void loadVote()
}
async function selectVote(value: WordAnalysisVote) {
  const submittedTarget = target.value

  if (isSaving.value || status.value !== 'ready' || !submittedTarget)
    return

  const previous = vote.value
  const isCurrentTarget = () => !lookup?.signal.aborted && target.value === submittedTarget
  vote.value = previous === value ? null : value
  isSaving.value = true
  closePanel()

  try {
    const state = await repository.setWordAnalysisVote(submittedTarget, vote.value)

    if (!isCurrentTarget())
      return

    applyVoteState(state)

    if (!state.available)
      toast.warn(t('analysis.wordAnalysisVoteUnavailable'))
  }
  catch {
    if (isCurrentTarget()) {
      vote.value = previous
      toast.error(t('analysis.wordAnalysisVoteError'))
    }
  }
  finally {
    isSaving.value = false
  }
}
function applyVoteState(state: WordAnalysisFeedbackState) {
  status.value = state.available ? 'ready' : 'unavailable'
  vote.value = state.available ? state.vote : null
}

onClickOutside(root, () => {
  isOpen.value = false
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
      :aria-expanded="isOpen"
      :aria-controls="panelId"
      @click.stop="togglePanel"
    />
    <Transition name="rating-panel">
      <div
        v-if="isOpen"
        :id="panelId"
        class="rating-panel"
        role="group"
        :aria-label="t('analysis.wordAnalysisVote')"
      >
        <template v-if="status === 'ready' || status === 'loading'">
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

  button {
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
