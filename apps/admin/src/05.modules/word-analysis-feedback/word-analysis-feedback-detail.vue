<script setup lang="ts">
import type { LlmAnalysisDomain, WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { serializeWordAnalysis } from '@injurka/insight-book-contracts'
import { KitBtn, KitError } from '@injurka/insight-book-ui-kit'
import { onMounted, onScopeDispose, ref, shallowRef } from 'vue'
import { useRepos } from '~/00.plugins/di'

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
      <div v-for="(analysis, index) in updated ? [snapshot, updated] : [snapshot]" :key="index">
        <h3>{{ index ? 'Результат перегенерации' : 'Разбор, который оценили' }}</h3>
        <p v-if="analysis.transcription">
          {{ analysis.transcription }}
        </p>
        <p><strong>{{ analysis.translation }}</strong></p>
        <ul v-if="analysis.grammarRules.length">
          <li v-for="(rule, ruleIndex) in analysis.grammarRules" :key="ruleIndex">
            <strong>{{ rule.pattern }}</strong> {{ rule.explanation }} {{ rule.example }}
          </li>
        </ul>
        <ul v-if="analysis.vocabulary.length">
          <li v-for="(entry, entryIndex) in analysis.vocabulary" :key="entryIndex">
            <strong>{{ entry.word }}</strong> {{ entry.transcription }} {{ entry.meaning }} {{ entry.usageInContext }}
          </li>
        </ul>
      </div>
    </div>
    <p v-if="updated && snapshot" role="status">
      {{ serializeWordAnalysis(updated) === serializeWordAnalysis(snapshot) ? 'Перегенерация вернула тот же разбор.' : 'Общий кэш обновлён.' }}
    </p>
    <KitBtn v-if="report.current && snapshot" :disabled="isRegenerating" @click="regenerate">
      {{ isRegenerating ? 'Перегенерируем…' : 'Перегенерировать разбор' }}
    </KitBtn>
  </div>
</template>

<style scoped>
.detail {
  padding: 10px 4px;
}

.analyses {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: 16px;
  overflow-wrap: anywhere;
}

.analyses > div {
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 8px;
}

.detail > .kit-btn {
  margin-top: 12px;
}
</style>
