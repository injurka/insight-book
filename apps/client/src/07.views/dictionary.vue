<script setup lang="ts">
import { DictionaryView } from '~/05.modules/dictionary'
import { useTrainingStore } from '~/05.modules/srs-training'

const training = useTrainingStore()
const isTrainingOpen = ref(false)
const SrsTrainingDialog = lazyComponent(() => import('~/05.modules/srs-training/dialog'))

function openTraining(mode: typeof training.trainingMode) {
  training.trainingMode = mode
  isTrainingOpen.value = true
}
</script>

<template>
  <DictionaryView
    :review-count="training.totalReviewCount"
    :is-training-open="isTrainingOpen"
    @open-training="openTraining"
  />
  <SrsTrainingDialog v-model:visible="isTrainingOpen" />
</template>
