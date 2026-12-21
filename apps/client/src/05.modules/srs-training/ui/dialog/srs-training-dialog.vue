<script setup lang="ts">
import type { UserDictItem } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { useFullscreen } from '@vueuse/core'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRepos } from '~/00.plugins/di'
import { setTrainingActive } from '~/01.shared/composables/use-activity-heartbeat'
import { useToast } from '~/01.shared/composables/use-toast'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { CardState, Flashcard } from '~/03.domain/entities/flashcard.entity.ts'
import { useSrsSession } from '../../composables/use-srs-session'
import { useTrainingStore } from '../../store/training.store'
import SrsCardView from './srs-training-views/srs-card-view.vue'
import SrsModeMatch from './srs-training-views/srs-mode-match.vue'
import SrsSetupView from './srs-training-views/srs-setup-view.vue'
import SrsSummaryView from './srs-training-views/srs-summary-view.vue'

interface Props {
  plannedCards?: UserDictItem[]
}

const props = defineProps<Props>()
const emit = defineEmits<{ recorded: [id: number, grade: number] }>()
const visible = defineModel<boolean>('visible', { required: true })

const repos = useRepos()
const trainingStore = useTrainingStore()
const toast = useToast()
const { t } = useI18n()
const {
  isFullscreen: isNativeFullscreen,
  toggle: toggleNativeFullscreen,
  isSupported: isNativeFullscreenSupported,
} = useFullscreen()
const {
  sessionState,
  currentIndex,
  stats,
  timeSpentMs,
  accuracy,
  startSession: _startSession,
  finishSession,
  recordAnswer,
  reset: resetSession,
} = useSrsSession()

const plannedQueue = ref<UserDictItem[]>([])
const previousMode = trainingStore.trainingMode
const isLocalFullscreen = ref(false)
const isSubmittingGrade = ref(false)
const activeModes = ref<Record<string, boolean>>({
  'standard': false,
  'audio': false,
  'writing': false,
  'typing': false,
  'choice': false,
  'choice-reverse': false,
  'scramble': false,
  'collocations': false,
  'radicals': false,
})

const reviewQueue = computed(() => props.plannedCards ? plannedQueue.value : trainingStore.reviewQueue)
const isFullscreen = computed(() => isNativeFullscreen.value || isLocalFullscreen.value)
const remainingQueue = computed(() => reviewQueue.value.slice(currentIndex.value))
const newCount = computed(() => remainingQueue.value.filter(c => new Flashcard(c).isNew()).length)
const reviewCount = computed(() => remainingQueue.value.filter(c => new Flashcard(c).isReview() || new Flashcard(c).isLearning()).length)
const currentCard = computed(() => reviewQueue.value[currentIndex.value])
const isFinished = computed(() => currentIndex.value >= reviewQueue.value.length)
const activeView = computed(() => {
  if (sessionState.value === 'setup')
    return SrsSetupView

  if (sessionState.value === 'finished')
    return SrsSummaryView

  if (trainingStore.trainingMode === 'match')
    return SrsModeMatch

  return SrsCardView
})

watch(() => visible.value && sessionState.value === 'active', setTrainingActive, { flush: 'sync' })
watch(visible, (val) => {
  if (val) {
    resetSession()

    if (props.plannedCards?.length) {
      trainingStore.trainingMode = 'srs'
      plannedQueue.value = [...props.plannedCards]
      activeModes.value.standard = true
      _startSession()
    }
  }
  else if (!props.plannedCards) {
    trainingStore.fetchTrainingQueue({ mode: 'srs', deckId: ['all'], difficulty: ['all'] })
  }
}, { immediate: Boolean(props.plannedCards) })
watch(currentIndex, () => {
  if (isFinished.value && sessionState.value === 'active')
    finishSession()
})

async function toggleFullscreen() {
  isLocalFullscreen.value = !isLocalFullscreen.value

  if (isNativeFullscreenSupported.value) {
    try {
      if (isLocalFullscreen.value && !isNativeFullscreen.value)
        await toggleNativeFullscreen()

      else if (!isLocalFullscreen.value && isNativeFullscreen.value)
        await toggleNativeFullscreen()
    }
    catch (e) {
      console.warn('Native fullscreen failed', e)
    }
  }
}
async function startSession(options: {
  deckId: (number | 'all' | 'none')[] | number | 'all' | 'none'
  difficulty: string[]
  modes: Record<string, boolean>
}) {
  try {
    activeModes.value = options.modes
    await trainingStore.fetchTrainingQueue({
      mode: trainingStore.trainingMode,
      deckId: options.deckId,
      difficulty: options.difficulty,
    })

    if (reviewQueue.value.length === 0) {
      toast.info(t('dictionary.emptySearch'))

      return
    }

    _startSession()
  }
  catch {
    toast.error(t('dictionary.loadCardsError'))
  }
}
function isCurrentReview(card: typeof currentCard.value) {
  return visible.value && card === currentCard.value
}

function isPracticeMode() {
  return ['deep_dive', 'cram', 'match'].includes(trainingStore.trainingMode)
}

async function handleGrade(grade: number) {
  if (isSubmittingGrade.value || !currentCard.value)
    return

  const isNew = new Flashcard(currentCard.value).isNew()

  if (isPracticeMode()) {
    recordAnswer(isNew, grade)

    if (grade === 1 && trainingStore.trainingMode === 'cram')
      reviewQueue.value.push({ ...currentCard.value, state: CardState.Learning })

    currentIndex.value++

    return
  }

  isSubmittingGrade.value = true

  try {
    const cardRef = currentCard.value
    await repos.dictionary.submitReview(cardRef.id, grade)
    emit('recorded', cardRef.id, grade)

    if (!isCurrentReview(cardRef))
      return

    recordAnswer(isNew, grade)

    if (grade === 1) {
      reviewQueue.value.push({ ...cardRef, state: isNew ? CardState.Learning : CardState.Relearning })
    }

    currentIndex.value++
  }
  catch {
    toast.error(t('dictionary.saveWordError'))
  }
  finally {
    isSubmittingGrade.value = false
  }
}
function handleClose() {
  visible.value = false
}

onScopeDispose(() => {
  setTrainingActive(false)

  if (props.plannedCards)
    trainingStore.trainingMode = previousMode
})
</script>

<template>
  <KitDialog
    v-model:visible="visible"
    :max-width="800"
    persistent
    class="srs-dialog"
    :minimizable="false"
    :closable="!trainingStore.isLoadingQueue"
    :fullscreen="isFullscreen"
  >
    <template #header-actions>
      <button
        class="dialog-icon-btn fullscreen-button"
        :aria-label="isFullscreen ? 'Обычный экран' : 'На весь экран'"
        :title="isFullscreen ? 'Обычный экран' : 'На весь экран'"
        @click="toggleFullscreen"
      >
        <Icon :icon="isFullscreen ? 'mdi:fullscreen-exit' : 'mdi:fullscreen'" />
      </button>
    </template>

    <template #header>
      <div class="srs-header">
        <h2 class="dialog-title">
          <template v-if="sessionState === 'setup'">
            {{ trainingStore.trainingMode === 'srs' ? t('dictionary.setupSrs') : trainingStore.trainingMode === 'cram' ? 'Зубрёжка' : trainingStore.trainingMode === 'match' ? 'Матчинг' : t('dictionary.deepDiveTraining') }}
          </template>
          <template v-else-if="sessionState === 'finished'">
            {{ t('dictionary.sessionSummary') }}
          </template>
          <template v-else>
            {{ trainingStore.trainingMode === 'srs' ? t('dictionary.reviewSrs') : trainingStore.trainingMode === 'cram' ? 'Зубрёжка' : trainingStore.trainingMode === 'match' ? 'Матчинг' : t('dictionary.deepDiveTraining') }}
          </template>
        </h2>

        <div v-if="sessionState === 'active' && !isFinished && trainingStore.trainingMode === 'srs'" class="srs-stats">
          <span class="stat-new" :title="t('dictionary.newCards')">{{ newCount }}</span>
          <span class="stat-review" :title="t('dictionary.onReview')">{{ reviewCount }}</span>
        </div>
        <div v-else-if="sessionState === 'active' && !isFinished" class="srs-stats">
          <span class="stat-review" :title="t('dictionary.cardsLeft')">{{ remainingQueue.length }}</span>
        </div>
      </div>
    </template>

    <div class="srs-training-content" :class="{ 'is-session': sessionState !== 'setup' }">
      <KeepAlive>
        <component
          :is="activeView"
          :card="currentCard"
          :current-index="currentIndex"
          :stats="stats"
          :accuracy="accuracy"
          :time-spent-ms="timeSpentMs"
          :is-submitting-grade="isSubmittingGrade"
          :modes="activeModes"
          :silent="plannedCards ? true : undefined"
          @start="startSession"
          @grade="handleGrade"
          @close="handleClose"
        />
      </KeepAlive>
    </div>
  </KitDialog>
</template>

<style lang="scss">
.srs-dialog {
  .dialog-body {
    scrollbar-width: none !important;
    -ms-overflow-style: none !important;
    flex-grow: 1;

    &::-webkit-scrollbar {
      display: none !important;
    }
  }
}
</style>

<style lang="scss" scoped>
.srs-header {
  display: flex;
  align-items: center;
  gap: 16px;

  .dialog-title {
    font-size: 1.125rem;
    font-weight: 600;
    margin: 0;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .srs-stats {
    display: flex;
    gap: 8px;
    font-weight: 600;
    font-size: 0.9rem;

    .stat-new {
      color: var(--fg-info-color);
      border-bottom: 2px solid currentColor;
      padding-bottom: 2px;
    }
    .stat-review {
      color: var(--fg-success-color);
      border-bottom: 2px solid currentColor;
      padding-bottom: 2px;
    }
  }
}

.srs-training-content {
  display: flex;
  flex-direction: column;
  flex-grow: 1;
  height: 100%;

  // Игровые вью (карточки, match, summary) растягиваются на свободное место,
  // чтобы .word-huge снова центрировался в высоком блоке, как раньше.
  // min-height убрали в 681d6e5b ради adaptive height setup-вью — там остаётся натуральная высота.
  &.is-session {
    min-height: 650px;
  }
}
</style>
