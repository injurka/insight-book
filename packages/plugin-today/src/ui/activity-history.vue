<script setup lang="ts">
import { computed, onScopeDispose, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { KitBtn, KitInput } from '~/02.kit'
import { useText } from '../locales'
import { localDate, summarize } from '../model/plan'
import { useToday } from '../model/runtime'

const { api, ctx, history, date } = useToday()
const { locale } = useI18n()
const t = useText()

const selected = ref(date.value)
const advice = ref('')
const waiting = ref(false)
const controller = new AbortController()

const dates = computed(() => Array.from({ length: 28 }, (_, i) => dayOffset(27 - i)))
const sessions = computed(() => new Map(history.value.map(([key, day]) => [key.slice(0, 10), day])))
const record = computed(() => sessions.value.get(selected.value))
const weekly = computed(() => {
  const week = history.value.filter(([key]) => key.slice(0, 10) >= dayOffset(6)).map(([, row]) => row)
  const stats = week.map(summarize)
  const tasks = week.flatMap(day => Object.entries(day.tasks))

  return {
    days: stats.filter(row => row.completed > 0).length,
    count: stats.reduce((sum, row) => sum + row.completed, 0),
    completedWords: tasks.filter(([key]) => key === 'core:new').reduce((sum, [, task]) => sum + task.items.length, 0),
    pages: tasks.filter(([key]) => key.startsWith('core:read-')).reduce((sum, [, task]) => sum + task.items.length, 0),
    min: Math.round(stats.reduce((sum, row) => sum + row.seconds, 0) / 60),
  }
})
const weak = computed(() => [...new Set(history.value.filter(([key]) => key.slice(0, 10) >= dayOffset(6)).flatMap(([, row]) => summarize(row).mistakes))])

function dayOffset(days: number) {
  const value = new Date(`${date.value}T12:00:00`)
  value.setDate(value.getDate() - days)

  return localDate(value)
}
async function suggest() {
  if (waiting.value)
    return

  waiting.value = true

  try {
    const response = await ctx.api.llm.generate<string>({
      prompt: `Give one actionable language learning tip in 2 sentences, language ${locale.value}. Weekly study activity: ${JSON.stringify(weekly.value)}`,
    }, { signal: controller.signal })
    advice.value = response.text || (typeof response.data === 'string' && response.data) || t('error')
  }
  catch {
    advice.value = t('error')
  }
  finally {
    waiting.value = false
  }
}

onScopeDispose(() => controller.abort())
</script>

<template>
  <section class="today-panel">
    <h2>{{ t('week') }}</h2>
    <div class="totals">
      <div v-for="(value, key) in weekly" :key="key">
        <strong>{{ value }}</strong><small>{{ t(key) }}</small>
      </div>
    </div>
    <p v-if="weak.length">
      {{ t('weak') }} · {{ weak.join(' · ') }}
    </p>
    <h3>{{ t('calendar') }}</h3>
    <div class="calendar">
      <button
        v-for="value in dates"
        :key="value"
        type="button"
        :aria-pressed="value === selected"
        :aria-label="value"
        :class="{ studied: summarize(sessions.get(value)).completed }"
        @click="selected = value"
      >
        {{ Number(value.slice(-2)) }}
      </button>
    </div>
    <KitInput
      v-model="selected"
      type="date"
      :max="date"
      :aria-label="t('calendar')"
    />
    <p v-if="!record || !Object.keys(record.tasks).length">
      {{ t('noPlan') }}
    </p>
    <div v-for="(task, key) in record?.tasks" :key="key" class="entry">
      <span>{{ task.title }}</span><span>{{ task.skipped ? t('skipped') : `${task.items.length}/${task.total}` }}</span>
    </div>
    <details v-if="!api.offline() && weekly.count">
      <summary>{{ t('advice') }}</summary>
      <p>{{ t('aiNote') }}</p>
      <KitBtn
        size="sm"
        variant="subtle"
        :disabled="waiting"
        @click="suggest"
      >
        {{ waiting ? '…' : t('advice') }}
      </KitBtn>
      <p>{{ advice }}</p>
    </details>
  </section>
</template>

<style scoped>
.totals {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 10px;
  margin: 18px 0 28px;
}
.totals div {
  background: var(--bg-primary-color);
  border-radius: 14px;
  padding: 16px;
}
strong {
  display: block;
  font-size: 1.55rem;
}
.calendar {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
  margin: 12px 0 18px;
}
.calendar button {
  background: var(--bg-primary-color);
  border: 1px solid var(--border-secondary-color);
  color: inherit;
  border-radius: 8px;
  cursor: pointer;
  font: inherit;
  padding: 8px 0;
}
.calendar .studied {
  background: var(--bg-accent-overlay-color);
  color: var(--fg-accent-color);
}
.calendar button[aria-pressed='true'] {
  border-color: var(--fg-accent-color);
}
.entry {
  display: flex;
  gap: 16px;
  justify-content: space-between;
  margin: 12px 0;
}
details {
  margin-top: 24px;
}
summary {
  cursor: pointer;
}
</style>
