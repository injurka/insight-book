<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { KitAlert, KitBtn, KitTextarea } from '@injurka/insight-book-ui-kit'
import { useI18n } from 'vue-i18n'
import { useAnalyzerVoice } from '../composables/use-analyzer-voice'

interface Props {
  prefix: string
  transcribe: (blob: Blob) => Promise<string>
  detectedLanguage: string
  isAnalyzing: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{ analyze: [customInput?: string] }>()
const text = defineModel<string>({ required: true })

const { t } = useI18n()
const {
  isRecording,
  isTranscribing,
  audioLevel,
  recordingDuration,
  voiceErrorKey,
  startRecording,
  stopRecording,
  cancelRecording,
} = useAnalyzerVoice(props.transcribe)

const label = (key: string) => t(`${props.prefix}.${key}`)
async function finish() {
  const result = await stopRecording()

  if (result) {
    text.value = result
    emit('analyze', result)
  }
}
function submit(event: KeyboardEvent) {
  if (event.shiftKey || event.isComposing || event.keyCode === 229)
    return

  event.preventDefault()

  if (text.value.trim() && !props.isAnalyzing)
    emit('analyze')
}
</script>

<template>
  <section class="composer">
    <div v-if="isRecording" class="controls">
      <Icon icon="mdi:microphone" :style="{ opacity: Math.min(1, .5 + audioLevel / 50) }" />
      <span>{{ label('voiceListeningHint') }} {{ Math.floor(recordingDuration / 60) }}:{{ String(recordingDuration % 60).padStart(2, '0') }}</span>
      <KitBtn
        icon
        variant="ghost"
        :aria-label="label('voiceCancelTooltip')"
        @click="cancelRecording"
      >
        <Icon icon="mdi:close" />
      </KitBtn>
      <KitBtn icon :aria-label="label('voiceStopTooltip')" @click="finish">
        <Icon icon="mdi:check" />
      </KitBtn>
    </div>
    <div v-else-if="isTranscribing" role="status">
      {{ label('voiceTranscribing') }}
    </div>
    <template v-else>
      <KitTextarea
        v-model="text"
        auto-grow
        :rows="2"
        :aria-label="label('inputLabel')"
        :placeholder="label('inputPlaceholder')"
        :disabled="isAnalyzing"
        @keydown.enter="submit"
      />
      <div class="controls">
        <KitBtn
          icon
          variant="subtle"
          :disabled="isAnalyzing"
          :aria-label="label('voiceStartTooltip')"
          @click="startRecording(() => { if (isRecording) void finish() })"
        >
          <Icon icon="mdi:microphone" />
        </KitBtn>
        <KitBtn
          v-if="text"
          icon
          variant="ghost"
          :disabled="isAnalyzing"
          :aria-label="label('clearInput')"
          @click="text = ''"
        >
          <Icon icon="mdi:close" />
        </KitBtn>
        <span><template v-if="text.trim() && detectedLanguage !== 'auto'">{{ detectedLanguage === 'zh' ? '中文' : detectedLanguage.toUpperCase() }}</template></span>
        <KitBtn :loading="isAnalyzing" :disabled="!text.trim()" @click="emit('analyze')">
          {{ label(isAnalyzing ? 'analyzingBtn' : 'analyzeBtn') }}<Icon icon="mdi:arrow-right" />
        </KitBtn>
      </div>
      <slot name="lookup" />
    </template>
    <KitAlert v-if="voiceErrorKey" variant="error">
      {{ label(voiceErrorKey) }} <KitBtn
        icon
        variant="ghost"
        :aria-label="label('dismiss')"
        @click="voiceErrorKey = null"
      >
        <Icon icon="mdi:close" />
      </KitBtn>
    </KitAlert>
  </section>
</template>

<style scoped>
.composer {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--border-secondary-color);
  background: var(--bg-secondary-color);
  border-radius: 14px;
  margin-bottom: 16px;
}
.controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.controls span {
  flex: 1;
  font-size: 0.8rem;
  color: var(--fg-secondary-color);
}
.composer :deep(textarea) {
  box-sizing: border-box;
  max-height: 40vh;
  overflow-y: auto;
  font-size: 1rem;
  line-height: 1.5;
}
</style>
