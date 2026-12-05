<script setup lang="ts">
import type { LlmAnalysisDomain, WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { serializeWordAnalysis } from '@injurka/insight-book-contracts'
import { KitBtn, KitError } from '@injurka/insight-book-ui-kit'
import { onMounted, onScopeDispose, ref, shallowRef } from 'vue'
import { useRepos } from '~/00.plugins/di'
import WordAnalysisFeedbackCard from './word-analysis-feedback-card.vue'

interface Props {
  report: WordAnalysisFeedbackQueue['data'][number]
}

const props = defineProps<Props>()
const emit = defineEmits<{ refresh: [] }>()

const { admin } = useRepos()

const snapshot = shallowRef<LlmAnalysisDomain>()
const updated = shallowRef<LlmAnalysisDomain>()
const error = ref('')
const isRegenerating = ref(false)
const request = new AbortController()

async function regenerate() {
  if (isRegenerating.value || !confirm(`Перегенерировать общий разбор слова «${props.report.word}»?`))
    return

  error.value = ''
  isRegenerating.value = true

  try {
    updated.value = await admin.regenerateWordAnalysis(props.report)
  }
  catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Не удалось перегенерировать разбор'
  }
  finally {
    isRegenerating.value = false
    emit('refresh')
  }
}

onScopeDispose(() => request.abort())

onMounted(async () => {
  try {
    snapshot.value = await admin.getWordAnalysisFeedback(props.report.cacheKey, props.report.revision, request.signal)
  }
  catch (cause) {
    if (!request.signal.aborted)
      error.value = cause instanceof Error ? cause.message : 'Не удалось загрузить разбор'
  }
})
</script>

<template>
  <div class="detail">
    <KitError v-if="error" :message="error" />
    <p v-else-if="!snapshot" role="status">
      Загружаем разбор…
    </p>
    <div v-if="snapshot" class="analyses">
      <WordAnalysisFeedbackCard title="Разбор, который оценили" :analysis="snapshot" />
      <WordAnalysisFeedbackCard v-if="updated" title="Результат перегенерации" :analysis="updated" />
    </div>
    <div v-if="snapshot && (report.current || updated)" class="detail-footer">
      <p v-if="updated" role="status">
        {{ serializeWordAnalysis(updated) === serializeWordAnalysis(snapshot) ? 'Перегенерация вернула тот же разбор.' : 'Общий кэш обновлён.' }}
      </p>
      <KitBtn v-if="report.current" :disabled="isRegenerating" @click="regenerate">
        {{ isRegenerating ? 'Перегенерируем…' : 'Перегенерировать разбор' }}
      </KitBtn>
    </div>
  </div>
</template>

<style scoped>
.detail {
  display: grid;
  gap: 12px;
}

.analyses {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
  gap: 12px;
}

.detail-footer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.detail-footer p {
  margin: 0;
  color: var(--fg-accent-color);
}

.detail-footer > .kit-btn {
  margin-inline-start: auto;
}
</style>
