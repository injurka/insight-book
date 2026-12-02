<script setup lang="ts">
import type { TokenizedSentence } from '../../../../shared/lib/dialogue-tokenizer'
import type { DialogueMessage } from '../../../../shared/types/dialogue'
import { Icon } from '@iconify/vue'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAnalysisStore } from '~/01.shared/store/analysis/analysis.store'
import { KitBtn, KitTooltip } from '~/02.kit'
import { useTextSelection } from '~/04.features/analysis'
import { tokenizeDialogueText, tokenizeDialogueTextServer } from '../../../../shared/lib/dialogue-tokenizer'
import { useDialogueRecorder } from '../../composables/use-dialogue-recorder'
import DialogueFeedbackCard from './dialogue-feedback-card.vue'

interface Props {
  message: DialogueMessage
  messageIndex?: number
  targetLanguage: string
  autoExpandTranslations?: boolean
  autoExpandTranscriptions?: boolean
  isPlayingReply: boolean
  isPlayingCorrection: boolean
  isLoadingAudio: boolean
  isSentencePlaying?: (msgId: string, idx: number) => boolean
  isSentenceLoading?: (msgId: string, idx: number) => boolean
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  messageIndex: 0,
  autoExpandTranslations: false,
  autoExpandTranscriptions: true,
  disabled: false,
})
const emit = defineEmits<{
  (e: 'playCorrection'): void
  (e: 'playSentence', sentenceIdx: number, text: string): void
  (e: 'edit', messageId: string, text: string): void
  (e: 'delete', messageId: string): void
}>()

const { t } = useI18n()
const { onPointerDown, onPointerUp, onWordClick } = useTextSelection({ suppressClickAfterLongPress: true })
const analysisStore = useAnalysisStore()
const recorder = useDialogueRecorder()

const manualVisibility = ref<Record<number, boolean>>({})
const manualTranscriptionVisibility = ref<Record<number, boolean>>({})
const serverSentences = ref<TokenizedSentence[] | null>(null)
const isActionsOpen = ref(false)
const isEditing = ref(false)
const editText = ref('')
const editTextareaRef = ref<HTMLTextAreaElement | null>(null)

// Edit / delete controls for user messages
const isUserMessage = computed(() => props.message.role === 'user')
const formattedEditDuration = computed(() => {
  const m = Math.floor(recorder.recordingDuration.value / 60)
  const s = recorder.recordingDuration.value % 60

  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
})
const baseSentId = computed(() => (props.messageIndex + 1) * 1000)
const correctionBaseSentId = computed(() => (props.messageIndex + 1) * 1000 + 500)
// Tokenize text into sentences and words for click/long-press interactions
const tokenizedSentences = computed(() => {
  if (serverSentences.value?.length) {
    return serverSentences.value
  }

  if (!props.message.content) {
    return []
  }

  return tokenizeDialogueText(props.message.content, props.targetLanguage, baseSentId.value)
})

watch(() => props.autoExpandTranslations, () => {
  manualVisibility.value = {}
})
watch(() => props.autoExpandTranscriptions, () => {
  manualTranscriptionVisibility.value = {}
})
watch(() => [props.message.content, props.targetLanguage, baseSentId.value], async () => {
  if (props.message.tokenizedSentences?.length) {
    serverSentences.value = props.message.tokenizedSentences

    return
  }

  if (!props.message.content) {
    serverSentences.value = []

    return
  }

  serverSentences.value = await tokenizeDialogueTextServer(props.message.content, props.targetLanguage, baseSentId.value)
}, { immediate: true })

function handleBubbleClick() {
  if (!isUserMessage.value || isEditing.value || props.disabled)
    return

  isActionsOpen.value = !isActionsOpen.value
}
function startEdit() {
  editText.value = props.message.content
  isEditing.value = true
  isActionsOpen.value = false
  nextTick(() => {
    editTextareaRef.value?.focus()
    editTextareaRef.value?.select()
  })
}
function cancelEdit() {
  recorder.cancelRecording()
  isEditing.value = false
  editText.value = ''
}
function saveEdit() {
  const text = editText.value.trim()

  if (!text || recorder.isTranscribing.value)
    return

  emit('edit', props.message.id, text)
  cancelEdit()
}
async function finishVoiceEdit() {
  const text = await recorder.stopRecording(props.targetLanguage)

  if (text)
    editText.value = text
}
async function toggleVoiceEdit() {
  if (recorder.isRecording.value) {
    await finishVoiceEdit()

    return
  }

  if (recorder.isTranscribing.value)
    return

  await recorder.startRecording(async () => {
    if (recorder.isRecording.value)
      await finishVoiceEdit()
  }, 1600)
}
function checkSentencePlaying(idx: number): boolean {
  if (props.isSentencePlaying) {
    return props.isSentencePlaying(props.message.id, idx)
  }

  return props.isPlayingReply
}
function checkSentenceLoading(idx: number): boolean {
  if (props.isSentenceLoading) {
    return props.isSentenceLoading(props.message.id, idx)
  }

  return false
}
function isTranslationVisible(idx: number): boolean {
  if (manualVisibility.value[idx] !== undefined) {
    return manualVisibility.value[idx]
  }

  return Boolean(props.autoExpandTranslations && hasTranslation(idx))
}
function toggleSentenceTranslation(idx: number) {
  manualVisibility.value[idx] = !isTranslationVisible(idx)
}
function hasTranslation(idx: number): boolean {
  if (props.message.replySentences?.[idx]?.translation) {
    return true
  }

  if (tokenizedSentences.value.length === 1 && props.message.replyTranslation) {
    return true
  }

  return Boolean(props.message.replyTranslation)
}
function getSentenceTranslation(idx: number): string {
  if (props.message.replySentences?.[idx]?.translation) {
    return props.message.replySentences[idx].translation
  }

  return props.message.replyTranslation || ''
}
function isTranscriptionVisible(idx: number): boolean {
  if (manualTranscriptionVisibility.value[idx] !== undefined) {
    return manualTranscriptionVisibility.value[idx]
  }

  return Boolean(props.autoExpandTranscriptions && hasTranscription(idx))
}
function toggleSentenceTranscription(idx: number) {
  manualTranscriptionVisibility.value[idx] = !isTranscriptionVisible(idx)
}
function hasTranscription(idx: number): boolean {
  if (props.message.replySentences?.[idx]?.transcription) {
    return true
  }

  if (tokenizedSentences.value.length === 1 && props.message.replyTranscription) {
    return true
  }

  return Boolean(props.message.replyTranscription)
}
function getSentenceTranscription(idx: number): string {
  if (props.message.replySentences?.[idx]?.transcription) {
    return props.message.replySentences[idx].transcription
  }

  return props.message.replyTranscription || ''
}
function isWordActive(sentId: number, tokenIdx: number, isPunct: boolean): boolean {
  if (isPunct) {
    return false
  }

  return analysisStore.activeTokenId === `${sentId}-${tokenIdx}`
}
</script>

<template>
  <div class="message-row" :class="[message.role]">
    <!-- Inline actions for user messages (edit / delete) -->
    <transition name="actions-pop">
      <div v-if="isUserMessage && isActionsOpen && !isEditing" class="user-message-actions">
        <KitTooltip :text="t('plugins.dialogue-trainer.editMessage')" placement="left">
          <button
            type="button"
            class="msg-action-btn"
            :aria-label="t('plugins.dialogue-trainer.editMessage')"
            @click="startEdit"
          >
            <Icon icon="mdi:pencil-outline" />
          </button>
        </KitTooltip>

        <KitTooltip :text="t('plugins.dialogue-trainer.deleteMessage')" placement="left">
          <button
            type="button"
            class="msg-action-btn is-danger"
            :aria-label="t('plugins.dialogue-trainer.deleteMessage')"
            @click="emit('delete', message.id)"
          >
            <Icon icon="mdi:trash-can-outline" />
          </button>
        </KitTooltip>
      </div>
    </transition>

    <!-- Message Bubble -->
    <div
      class="bubble"
      :class="[
        message.role,
        { 'is-loading': message.isLoading, 'is-editing': isEditing },
      ]"
      @click="handleBubbleClick"
    >
      <!-- Feedback Card for Assistant Messages -->
      <DialogueFeedbackCard
        v-if="message.role === 'assistant' && (message.feedback || message.correctedSentence || message.isCorrect !== undefined)"
        :is-correct="message.isCorrect"
        :feedback="message.feedback"
        :corrected-sentence="message.correctedSentence"
        :corrected-transcription="message.correctedTranscription"
        :auto-expand-transcriptions="autoExpandTranscriptions"
        :base-sent-id="correctionBaseSentId"
        :target-language="targetLanguage"
        :is-playing-audio="isPlayingCorrection"
        :is-loading-audio="isLoadingAudio"
        @play-correction="emit('playCorrection')"
      />

      <!-- In-bubble Loading Placeholder (before content arrives) -->
      <div v-if="message.isLoading && !message.content" class="bubble-loading-placeholder">
        <span class="pulse-dot dot-1" />
        <span class="pulse-dot dot-2" />
        <span class="pulse-dot dot-3" />
        <span class="loading-label">{{ t('plugins.dialogue-trainer.analyzing', 'Анализирую ответ...') }}</span>
      </div>

      <!-- Edit Mode for User Messages -->
      <div v-else-if="isEditing" class="edit-mode">
        <textarea
          ref="editTextareaRef"
          v-model="editText"
          class="edit-textarea"
          :placeholder="t('plugins.dialogue-trainer.editPlaceholder')"
          @keydown.enter.exact.prevent="saveEdit"
        />
        <div v-if="recorder.isRecording.value || recorder.isTranscribing.value" class="edit-recording-state">
          <span v-if="recorder.isRecording.value" class="pulsing-dot" />
          <Icon v-else icon="mdi:loading" class="spin-icon" />
          <span>{{ recorder.isTranscribing.value ? t('plugins.dialogue-trainer.transcribing') : t('plugins.dialogue-trainer.listening') }}</span>
          <span v-if="recorder.isRecording.value" class="edit-recording-timer">{{ formattedEditDuration }}</span>
        </div>
        <div class="edit-actions">
          <KitTooltip :text="recorder.isRecording.value ? t('plugins.dialogue-trainer.recordingDone') : t('plugins.dialogue-trainer.rerecord')">
            <KitBtn
              size="sm"
              :variant="recorder.isRecording.value ? 'solid' : 'tonal'"
              :color="recorder.isRecording.value ? 'primary' : undefined"
              :icon="recorder.isRecording.value ? 'mdi:stop' : 'mdi:microphone'"
              :disabled="recorder.isTranscribing.value || props.disabled"
              :aria-label="recorder.isRecording.value ? t('plugins.dialogue-trainer.recordingDone') : t('plugins.dialogue-trainer.rerecord')"
              @click="toggleVoiceEdit"
            />
          </KitTooltip>
          <div class="edit-actions-spacer" />
          <KitBtn size="sm" variant="tonal" @click="cancelEdit">
            {{ t('plugins.dialogue-trainer.cancel') }}
          </KitBtn>
          <KitBtn
            size="sm"
            color="primary"
            :disabled="!editText.trim() || recorder.isTranscribing.value"
            @click="saveEdit"
          >
            {{ t('plugins.dialogue-trainer.saveEdit') }}
          </KitBtn>
        </div>
      </div>

      <!-- Dialogue Content -->
      <div v-else class="dialogue-content">
        <div
          class="message-text"
          @pointerdown="onPointerDown"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
          @click="onWordClick"
        >
          <div
            v-for="sentence in tokenizedSentences"
            :key="sentence.sentId"
            class="sentence-wrapper"
          >
            <span
              class="sentence"
              :data-sent-id="sentence.sentId"
              :data-raw-sent="encodeURIComponent(sentence.rawSent)"
              @contextmenu.prevent
            >
              <template
                v-for="(token, tIdx) in sentence.tokens"
                :key="tIdx"
              >
                <span
                  class="word"
                  :class="[
                    token.isPunct ? 'is-punctuation' : '',
                    { 'is-active': isWordActive(sentence.sentId, token.tokenIdx, token.isPunct) },
                  ]"
                  :data-word="encodeURIComponent(token.word)"
                  :data-pos="token.pos"
                  :data-sent-id="sentence.sentId"
                  :data-token-idx="token.tokenIdx"
                >{{ token.word }}</span>{{ token.spacingClass === 'add-space' ? ' ' : '' }}
              </template>

              <!-- Sentence Actions at end of sentence (Audio & Translate icons without text) -->
              <span v-if="message.role === 'assistant'" class="sentence-inline-actions">
                <button
                  type="button"
                  class="sentence-action-btn audio-btn"
                  :class="{ 'is-playing': checkSentencePlaying(sentence.index) }"
                  :disabled="checkSentenceLoading(sentence.index)"
                  :aria-label="t('plugins.dialogue-trainer.listenSentence', 'Озвучить предложение')"
                  @pointerdown.stop
                  @click.stop="emit('playSentence', sentence.index, sentence.rawSent)"
                >
                  <Icon
                    :icon="checkSentenceLoading(sentence.index)
                      ? 'mdi:loading'
                      : (checkSentencePlaying(sentence.index) ? 'mdi:pause' : 'mdi:volume-high')"
                    :class="{ 'spin-icon': checkSentenceLoading(sentence.index), 'pulse-icon': checkSentencePlaying(sentence.index) }"
                  />
                </button>

                <button
                  v-if="hasTranscription(sentence.index)"
                  type="button"
                  class="sentence-action-btn transcription-btn"
                  :class="{ 'is-active': isTranscriptionVisible(sentence.index) }"
                  :aria-pressed="isTranscriptionVisible(sentence.index)"
                  :aria-label="isTranscriptionVisible(sentence.index)
                    ? t('plugins.dialogue-trainer.hideTranscriptionSentence')
                    : t('plugins.dialogue-trainer.transcriptionSentence')"
                  @pointerdown.stop
                  @click.stop="toggleSentenceTranscription(sentence.index)"
                >
                  <Icon icon="mdi:alphabet-latin" />
                </button>

                <button
                  v-if="hasTranslation(sentence.index)"
                  type="button"
                  class="sentence-action-btn translate-btn"
                  :class="{ 'is-active': isTranslationVisible(sentence.index) }"
                  :aria-pressed="isTranslationVisible(sentence.index)"
                  :aria-label="t('plugins.dialogue-trainer.translateSentence', 'Перевести предложение')"
                  @pointerdown.stop
                  @click.stop="toggleSentenceTranslation(sentence.index)"
                >
                  <Icon :icon="isTranslationVisible(sentence.index) ? 'mdi:translate-off' : 'mdi:translate'" />
                </button>
              </span>
            </span>

            <!-- Sentence transcription (Pinyin / IPA) pill -->
            <transition name="sentence-fade">
              <div
                v-if="message.role === 'assistant' && isTranscriptionVisible(sentence.index)"
                class="sentence-transcription-box"
                @pointerdown.stop
              >
                <span class="transcription-badge">{{ targetLanguage === 'zh' ? 'PY' : 'IPA' }}</span>
                <span class="transcription-text">{{ getSentenceTranscription(sentence.index) }}</span>
              </div>
            </transition>

            <!-- Sentence translation box under each sentence -->
            <transition name="sentence-fade">
              <div
                v-if="message.role === 'assistant' && isTranslationVisible(sentence.index)"
                class="sentence-translation-box"
                @pointerdown.stop
              >
                <Icon icon="mdi:format-quote-close" class="quote-icon" />
                <span class="translation-text">{{ getSentenceTranslation(sentence.index) }}</span>
              </div>
            </transition>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.message-row {
  display: flex;
  width: 100%;
  margin-bottom: 12px;

  &.user {
    justify-content: flex-end;

    .bubble {
      max-width: 86%;
      background: rgba(var(--fg-accent-color-rgb), 0.12);
      border: 1px solid rgba(var(--fg-accent-color-rgb), 0.25);
      border-radius: 18px 18px 4px 18px;

      .message-text {
        color: var(--fg-primary-color);
        font-size: 0.98rem;
        font-weight: 500;
        line-height: 1.55;
      }
    }
  }

  &.assistant {
    justify-content: flex-start;

    .bubble {
      max-width: 90%;
      background: var(--bg-secondary-color);
      border: 1px solid var(--border-secondary-color);
      border-radius: 18px 18px 18px 4px;
      position: relative;
      overflow: hidden;

      &.is-loading {
        border-color: rgba(var(--fg-accent-color-rgb), 0.35);

        &::before {
          content: '';
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          height: 3px;
          background: linear-gradient(
            90deg,
            transparent,
            rgba(var(--fg-accent-color-rgb), 0.3),
            var(--fg-accent-color),
            rgba(var(--fg-accent-color-rgb), 0.3),
            transparent
          );
          animation: scan 1.8s infinite ease-in-out;
        }
      }
    }
  }
}

.bubble {
  padding: 12px 14px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
  transition: border-color 0.2s ease;
}

.bubble-loading-placeholder {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px;
  color: var(--fg-muted-color);
  font-size: 0.88rem;

  .pulse-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--fg-accent-color);
    animation: bounce 1.4s infinite ease-in-out both;

    &.dot-1 {
      animation-delay: -0.32s;
    }
    &.dot-2 {
      animation-delay: -0.16s;
    }
  }

  .loading-label {
    margin-left: 4px;
    font-style: italic;
  }
}

.dialogue-content {
  display: flex;
  flex-direction: column;
}

.message-text {
  font-size: 0.98rem;
  line-height: 1.55;
  color: var(--fg-primary-color);
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  overflow-wrap: break-word;
  word-break: normal;
}

.sentence-wrapper {
  display: block;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  overflow-wrap: break-word;
  word-break: normal;
}

.sentence {
  display: block;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
  border-radius: 4px;
  transition: background-color 0.2s ease;
  overflow-wrap: break-word;
  word-break: normal;

  &:hover {
    background-color: var(--bg-hover-color);
  }
}

.word {
  cursor: pointer;
  padding: 1px 2px;
  border-radius: 4px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
  overflow-wrap: break-word;

  &:not(.is-punctuation):hover {
    background-color: rgba(var(--fg-accent-color-rgb), 0.18);
    color: var(--fg-accent-color);
  }

  &.is-active {
    background-color: var(--fg-accent-color);
    color: var(--bg-primary-color);
    font-weight: 600;
  }

  &.is-punctuation {
    cursor: default;
    padding: 0;
  }
}

.sentence-inline-actions {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: 6px;
  vertical-align: middle;
  user-select: none;
  white-space: nowrap;
}

.sentence-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: var(--bg-hover-color);
  color: var(--fg-secondary-color);
  font-size: 15px;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;

  &:hover,
  &.is-playing,
  &.is-active {
    background: rgba(var(--fg-accent-color-rgb), 0.16);
    color: var(--fg-accent-color);
  }

  &:focus-visible {
    outline: 2px solid var(--fg-accent-color);
    outline-offset: -2px;
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}

.sentence-transcription-box {
  display: flex;
  width: fit-content;
  align-items: baseline;
  gap: 5px;
  min-height: 24px;
  box-sizing: border-box;
  margin-top: 4px;
  padding: 1px 7px;
  border-radius: 6px;
  background: rgba(var(--fg-accent-color-rgb), 0.06);
  border: 1px dashed rgba(var(--fg-accent-color-rgb), 0.25);
  color: var(--fg-secondary-color);
  font-size: 0.82rem;
  line-height: 20px;
  max-width: 100%;

  .transcription-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 16px;
    font-size: 0.62rem;
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0.04em;
    padding: 0 4px;
    border-radius: 4px;
    background: rgba(var(--fg-accent-color-rgb), 0.16);
    color: var(--fg-accent-color);
    flex-shrink: 0;
    user-select: none;
  }

  .transcription-text {
    font-family: var(--app-font-family, 'Maple Mono CN', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
    letter-spacing: 0.01em;
    line-height: 20px;
    color: var(--fg-primary-color);
    opacity: 0.88;
    overflow-wrap: break-word;
    min-width: 0;
  }
}

.sentence-translation-box {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 6px 0 8px 0;
  padding: 6px 10px;
  background: rgba(var(--fg-accent-color-rgb), 0.08);
  border-left: 3px solid var(--fg-accent-color);
  border-radius: 0 8px 8px 0;
  color: var(--fg-secondary-color);
  font-size: 0.88rem;
  line-height: 1.45;

  .quote-icon {
    font-size: 14px;
    margin-top: 2px;
    opacity: 0.6;
    flex-shrink: 0;
  }

  .translation-text {
    font-style: italic;
  }
}

.spin-icon {
  animation: spin 1s linear infinite;
}

.pulse-icon {
  animation: pulse 1.2s infinite ease-in-out;
}

@keyframes spin {
  100% {
    transform: rotate(360deg);
  }
}

@keyframes pulse {
  0%,
  100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.15);
    opacity: 0.85;
  }
}

@keyframes scan {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(100%);
  }
}

@keyframes bounce {
  0%,
  80%,
  100% {
    transform: scale(0);
  }
  40% {
    transform: scale(1);
  }
}

.sentence-fade-enter-active,
.sentence-fade-leave-active {
  transition: opacity 0.2s ease;
}

.sentence-fade-enter-from,
.sentence-fade-leave-to {
  opacity: 0;
}

/* Inline actions (edit / delete) to the left of the user bubble */
.user-message-actions {
  display: flex;
  flex-direction: column;
  gap: 4px;
  align-self: center;
  margin-right: 6px;
  flex-shrink: 0;

  .msg-action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid var(--border-secondary-color);
    background: var(--bg-secondary-color);
    color: var(--fg-secondary-color);
    font-size: 0.95rem;
    cursor: pointer;
    transition: all 0.15s ease;

    &:hover {
      color: var(--fg-accent-color);
      border-color: var(--fg-accent-color);
      background: var(--bg-hover-color);
    }

    &.is-danger:hover {
      color: var(--fg-error-color);
      border-color: var(--fg-error-color);
    }
  }
}

.actions-pop-enter-active,
.actions-pop-leave-active {
  transition: all 0.15s ease-out;
}

.actions-pop-enter-from,
.actions-pop-leave-to {
  opacity: 0;
  transform: translateX(6px);
}

/* Edit mode inside the user bubble */
.edit-mode {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;

  .edit-textarea {
    width: 100%;
    resize: vertical;
    min-height: 48px;
    background: var(--bg-primary-color);
    border: 1px solid var(--border-primary-color);
    border-radius: 10px;
    padding: 8px 10px;
    font-family: inherit;
    font-size: 0.95rem;
    line-height: 1.45;
    color: var(--fg-primary-color);
    outline: none;

    &:focus {
      border-color: var(--fg-accent-color);
    }
  }

  .edit-recording-state {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.8rem;
    color: var(--fg-secondary-color);

    .edit-recording-timer {
      font-family: monospace;
      font-weight: 700;
      color: var(--fg-primary-color);
      letter-spacing: 0.5px;
    }
  }

  .edit-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .edit-actions-spacer {
    flex: 1;
  }
}

.pulsing-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgb(239, 68, 68);
  flex-shrink: 0;
  animation: edit-pulse 1.2s infinite ease-in-out;
}

@keyframes edit-pulse {
  0%,
  100% {
    opacity: 0.7;
    transform: scale(0.85);
  }

  50% {
    opacity: 1;
    transform: scale(1.2);
  }
}
</style>
