<script setup lang="ts">
import type { LlmAnalysisDomain, WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { serializeWordAnalysis } from '@injurka/insight-book-contracts'
import { KitBtn, KitError } from '@injurka/insight-book-ui-kit'
import { onMounted, onScopeDispose, ref, shallowRef } from 'vue'
import { useRepos } from '~/00.plugins/di'
import WordAnalysisFeedbackCard from './word-analysis-feedback-card.vue'
import WordAnalysisFeedbackReasons from './word-analysis-feedback-reasons.vue'

interface Props {
  report: WordAnalysisFeedbackQueue['data'][number]
}

const props = defineProps<Props>()
const emit = defineEmits<{ refresh: [] }>()

const { admin } = useRepos()

const snapshot = shallowRef<LlmAnalysisDomain>()
const updated = shallowRef<LlmAnalysisDomain>()
const updatedRevision = ref('')
const error = ref('')
const status = ref('')
const pending = ref(false)
const request = new AbortController()

async function regenerate() {
  if (pending.value)
    return

  const { report } = props

  if (!updated.value && !confirm(`Перегенерировать общий разбор слова «${report.word}»?`))
    return

  const revision = updatedRevision.value || report.revision
  error.value = ''
  status.value = ''
  pending.value = true

  try {
    const analysis = await admin.regenerateWordAnalysis({ ...report, revision })
    const bytes = new TextEncoder().encode(serializeWordAnalysis(analysis))
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    updatedRevision.value = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
    updated.value = analysis
    status.value = updatedRevision.value === revision ? 'Перегенерация вернула тот же разбор.' : 'Общий кэш обновлён.'
  }
  catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Не удалось обновить разбор'
  }
  finally {
    pending.value = false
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
    <WordAnalysisFeedbackReasons
      v-if="report.downvotes"
      :reasons="report.reasons"
      :downvotes="report.downvotes"
      compact
    />
    <KitError v-if="error" :message="error" />
    <p v-else-if="!snapshot" role="status">
      Загружаем разбор…
    </p>
    <div v-if="snapshot" class="analyses">
      <WordAnalysisFeedbackCard title="Разбор, который оценили" :analysis="snapshot" />
      <WordAnalysisFeedbackCard v-if="updated" title="Результат перегенерации" :analysis="updated" />
    </div>
    <div v-if="snapshot && ((report.current && report.downvotes > 0) || updated)" class="detail-footer">
      <p v-if="status" role="status">
        {{ status }}
      </p>
      <KitBtn class="regenerate" :disabled="pending" @click="regenerate">
        {{ pending ? 'Перегенерируем…' : updated ? 'Перегенерировать ещё раз' : 'Перегенерировать разбор' }}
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

.regenerate {
  margin-inline-start: auto;
}
</style>
