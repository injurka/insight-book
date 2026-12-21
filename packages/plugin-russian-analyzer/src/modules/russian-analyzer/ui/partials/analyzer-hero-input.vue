<script setup lang="ts">
import { AnalyzerComposer } from '@injurka/insight-book-analyzer-core'
import { requestSpeechToText } from '../../../../shared/lib/api'

interface Props {
  isAnalyzing: boolean
  detectedLanguage: string
}
defineProps<Props>()
const emit = defineEmits<{ analyze: [customInput?: string] }>()
const text = defineModel<string>({ required: true })
</script>

<template>
  <AnalyzerComposer
    v-model="text"
    prefix="plugins.russian-analyzer"
    :transcribe="requestSpeechToText"
    :is-analyzing="isAnalyzing"
    :detected-language="detectedLanguage"
    @analyze="emit('analyze', $event)"
  >
    <template #lookup>
      <slot name="lookup" />
    </template>
  </AnalyzerComposer>
</template>
