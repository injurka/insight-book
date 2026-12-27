<script setup lang="ts">
import { onScopeDispose } from 'vue'
import { useAnalysisStore } from '~/03.domain/analysis'
import { SentenceAnalysis, WordPopover } from '~/04.features/analysis/overlays'

interface Props {
  language: string
}

defineProps<Props>()
const analysis = useAnalysisStore()

onScopeDispose(() => {
  analysis.closePopover()
  analysis.closeSentenceAnalysis()
})
</script>

<template>
  <WordPopover hide-dictionary-actions />
  <SentenceAnalysis
    hide-quote-actions
    hide-dictionary-actions
    :source="{ bookId: 0, language }"
  />
</template>
