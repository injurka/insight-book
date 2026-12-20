<script setup lang="ts">
import type { LlmAnalysisDomain, WordAnalysisFeedbackQueue } from '@injurka/insight-book-contracts'
import { Icon } from '@iconify/vue'
import { serializeWordAnalysis } from '@injurka/insight-book-contracts'
import { KitAlert, KitBtn, KitError, KitSkeleton } from '@injurka/insight-book-ui-kit'
import { onMounted, onScopeDispose, ref, shallowRef } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { useConfirm } from '~/01.shared/composables/use-confirm'
import { useQueues } from '~/01.shared/store/queues.store'
import WordAnalysisFeedbackCard from './word-analysis-feedback-card.vue'
import WordAnalysisFeedbackReasons from './word-analysis-feedback-reasons.vue'

interface Props {
  report: WordAnalysisFeedbackQueue['data'][number]
}

const props = defineProps<Props>()
const emit = defineEmits<{ refresh: [] }>()

const queues = useQueues()
const { admin } = useRepos()
const { confirm } = useConfirm()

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

  if (!updated.value) {
    const accepted = await confirm({
      title: 'Перегенерация разбора',
      message: `Перегенерировать общий разбор слова «${report.word}»? Новый вариант заменит текущую версию в общем кэше.`,
      confirmLabel: 'Перегенерировать',
    })

    if (!accepted)
      return
  }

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
    void queues.refresh()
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
    <KitSkeleton v-else-if="!snapshot" height="180px" border-radius="10px" />
    <div v-if="snapshot" class="analyses">
      <WordAnalysisFeedbackCard title="Разбор, который оценили" :analysis="snapshot" />
      <WordAnalysisFeedbackCard v-if="updated" title="Результат перегенерации" :analysis="updated" />
    </div>
    <KitAlert v-if="status" variant="success" :message="status" />
    <div v-if="snapshot && ((report.current && report.downvotes > 0) || updated)" class="detail-footer">
      <KitBtn
        class="regenerate"
        :loading="pending"
        @click="regenerate"
      >
        <Icon v-if="!pending" icon="mdi:refresh" />
        <span>{{ pending ? 'Перегенерируем…' : updated ? 'Перегенерировать ещё раз' : 'Перегенерировать разбор' }}</span>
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
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 12px;
}
</style>
