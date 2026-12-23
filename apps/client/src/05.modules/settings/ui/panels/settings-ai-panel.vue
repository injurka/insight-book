<script setup lang="ts">
import { isTauri } from '~/01.shared/lib/env'
import AutoAnalyzeCard from './ai/auto-analyze-card.vue'
import ChatgptCard from './ai/chatgpt-card.vue'
import CustomLlmCard from './ai/custom-llm-card.vue'
</script>

<template>
  <div class="settings-ai-panel">
    <ChatgptCard v-if="isTauri" />
    <CustomLlmCard />
    <AutoAnalyzeCard />
  </div>
</template>

<style lang="scss" scoped>
.settings-ai-panel {
  display: flex;
  flex-direction: column;
  gap: 20px;
}
</style>
