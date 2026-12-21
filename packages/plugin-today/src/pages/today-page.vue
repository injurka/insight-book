<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { useText } from '../locales'
import { localDate, summarize } from '../model/plan'
import { usePlan } from '../model/use-plan'
import ActivityHistory from '../ui/activity-history.vue'
import PreferencesPanel from '../ui/preferences-panel.vue'

const {
  api,
  language,
  date,
  journal,
  history,
  settings,
  summary,
  start,
  active,
  status,
  sync,
  day,
  update,
  plan,
  next,
  percent,
  minutes,
  languages,
  books,
  book,
  readable,
  goal,
  feed,
  weak,
  loading,
  failed,
  changeTime,
  begin,
  review,
  sessionCards,
  recordCard,
  quote,
  showQuote,
  recordQuote,
  nextQuote,
  reload,
} = usePlan()
const { locale } = useI18n()
const t = useText()

const panel = ref('plan')

const label = computed(() => new Date(`${date.value}T12:00:00`).toLocaleDateString(locale.value, { weekday: 'long', month: 'long', day: 'numeric' }))
const streak = computed(() => {
  const cursor = new Date(`${date.value}T12:00:00`)
  const studied = new Set(history.value.filter(([, row]) => summarize(row).completed).map(([key]) => key.slice(0, 10)))

  if (!studied.has(date.value))
    cursor.setDate(cursor.getDate() - 1)

  let count = 0

  while (studied.has(localDate(cursor))) {
    count++
    cursor.setDate(cursor.getDate() - 1)
  }

  return count
})

watch(api.scope, () => {
  panel.value = 'plan'
})

function selectLanguage(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  journal.value = {
    ...journal.value,
    settings: { ...settings.value, language: value, bookId: 0 },
    changed: Date.now(),
  }
}
function stop() {
  active.value = ''
  update({ ended: true })
}
</script>

<template>
  <main class="today">
    <header>
      <RouterLink to="/">← {{ t('library') }}</RouterLink>
      <div class="tools">
        <select
          :value="language"
          :aria-label="t('language')"
          :disabled="panel === 'settings'"
          @change="selectLanguage"
        >
          <option v-for="lang in languages" :key="lang" :value="lang">
            {{ lang.toUpperCase() }}
          </option>
        </select>
        <button
          v-for="name in ['history', 'settings']"
          :key="name"
          type="button"
          :aria-pressed="panel === name"
          @click="panel = panel === name ? 'plan' : name"
        >
          {{ t(panel === name ? 'close' : name) }}
        </button>
      </div>
    </header>
    <div class="heading">
      <div><small>{{ label }}</small><h1>{{ t('name') }}</h1></div>
      <span v-if="streak">{{ t('streak') }} · {{ streak }}</span>
    </div>

    <p v-if="api.offline()" role="status">
      {{ t('noConnection') }}
    </p>
    <p v-else-if="status === 'error'" role="alert">
      {{ t('syncError') }} <button type="button" @click="sync">
        {{ t('retry') }}
      </button>
    </p>
    <PreferencesPanel v-if="panel === 'settings'" :books="books" @close="panel = 'plan'" />
    <ActivityHistory v-else-if="panel === 'history'" :key="language" />
    <template v-else>
      <section class="today-panel focus">
        <template v-if="day?.ended">
          <h2>✓ {{ t('finished') }}</h2>
          <p>{{ t('done') }} · {{ summary.completed }} · {{ Math.round(summary.seconds / 60) }} {{ t('min') }}</p>
          <button type="button" @click="update({ ended: false })">
            {{ t('again') }}
          </button>
        </template>
        <template v-else>
          <h2>{{ t('question') }}</h2>
          <div class="presets">
            <button
              v-for="value in [5, 15, 30, 60]"
              :key="value"
              type="button"
              :aria-pressed="!day?.light && minutes === value"
              @click="changeTime(value)"
            >
              {{ value }} {{ t('min') }}
            </button>
            <button type="button" :aria-pressed="!!day?.light" @click="changeTime(5, true)">
              {{ t('light') }}
            </button>
          </div>
          <small>{{ t('minutesNote') }}</small>
          <p v-if="settings.goal !== 'daily'">
            {{ t(settings.goal) }} · {{ settings.deadline }}
            <template v-if="['words', 'level', 'book'].includes(settings.goal)">
              · {{ goal }} {{ t(settings.goal === 'book' ? 'page' : 'completedWords') }} {{ t('perDay') }}
            </template>
            <template v-else-if="settings.topic">
              · {{ settings.topic }}
            </template>
          </p>
          <p v-if="loading" role="status">
            {{ t('loading') }}
          </p>
          <div v-else-if="plan.length" class="progress">
            <progress :aria-label="t('progress')" :value="percent" max="100" />
            <strong>{{ percent }}%</strong>
            <button
              v-if="next"
              type="button"
              class="primary"
              @click="begin(next)"
            >
              {{ t(summary.completed || active ? 'resume' : 'start') }} →
            </button>
            <span v-else-if="percent === 100">✓ {{ t('done') }}</span>
          </div>
          <p v-else>
            {{ t('empty') }} <RouterLink to="/">{{ t('library') }} →</RouterLink>
          </p>
        </template>
      </section>
      <p v-if="failed" role="alert">
        {{ t('error') }} <button type="button" @click="reload">
          {{ t('retry') }}
        </button>
      </p>
      <p v-if="book && !readable">
        {{ t('offlineReading') }}
      </p>
      <section v-if="!day?.ended && !loading && plan.length" class="today-panel list">
        <h2>{{ t('plan') }}</h2>
        <article v-for="row in plan" :key="row.key" :data-task="row.key">
          <div>
            <small>
              <template v-if="row.provider === 'reading-insights'">{{ t('prepare') }}</template>
              <template v-else-if="row.title !== t(row.category)">{{ t(row.category) }}</template>
              <template v-if="row.minutes"> {{ row.title !== t(row.category) ? "·" : "" }} ~{{ row.minutes }} {{ t('min') }}</template>
            </small>
            <h3>{{ row.title }}</h3>
            <small v-if="row.usesAi">{{ t('dialogueCost') }}</small>
            <small v-if="row.id === 'review' && feed">{{ t('due') }} · {{ feed.due }}</small>
            <small v-if="row.id === 'review' && weak.length">{{ t('weak') }} · {{ weak.map(item => item.word).join(' · ') }}</small>
          </div>
          <div class="tools">
            <span>{{ row.completed }}/{{ row.total }} {{ row.category === 'reading' ? t('page') : '' }}</span>
            <strong v-if="row.completed >= row.total">✓ {{ t('done') }}</strong>
            <button v-else-if="row.skipped" type="button" @click="start(row)">
              {{ t('restore') }}
            </button>
            <template v-else>
              <button type="button" @click="start(row, true)">
                {{ t('skip') }}
              </button>
              <button type="button" class="go" @click="begin(row)">
                {{ t(row.completed ? 'resume' : 'start') }} →
              </button>
            </template>
          </div>
        </article>
        <button type="button" @click="stop">
          {{ t('stop') }}
        </button>
      </section>
    </template>
    <component
      :is="api.reviewDialog"
      v-if="review"
      v-model:visible="review"
      :planned-cards="sessionCards"
      @recorded="recordCard"
    />
    <component
      :is="api.quoteDialog"
      v-if="showQuote && quote"
      :key="quote.id"
      v-model:visible="showQuote"
      :quote-text="quote.text"
      :quote-translation="quote.translation || ''"
      :book-language="language"
      silent
      @completed="recordQuote"
      @next="nextQuote"
    />
  </main>
</template>

<style scoped>
.today {
  max-width: 860px;
  width: 100%;
  margin: 0 auto;
  padding: 24px clamp(14px, 4vw, 36px) 100px;
  color: var(--fg-primary-color);
}
header,
.heading,
.tools,
.presets,
.progress,
article {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
header,
.heading,
article {
  justify-content: space-between;
}
.heading {
  margin: 30px 0 18px;
}
.heading span,
.tools span {
  font-size: 0.86rem;
  font-variant-numeric: tabular-nums;
}
.today :deep(.today-panel) {
  padding: clamp(16px, 3vw, 26px);
  background: var(--bg-secondary-color);
  border: 1px solid var(--border-secondary-color);
  border-radius: 20px;
  margin-bottom: 18px;
}
.today :deep(h1),
.today :deep(h2),
.today :deep(h3) {
  color: var(--fg-primary-color);
  margin: 0;
  line-height: 1.35;
}
h1 {
  font-size: clamp(2rem, 4vw, 2.5rem);
}
.today :deep(h2) {
  font-size: 1.22rem;
}
.today :deep(h3) {
  font-size: 1rem;
  overflow-wrap: anywhere;
}
.today :deep(small),
.today :deep(p) {
  color: var(--fg-secondary-color);
  display: block;
  line-height: 1.5;
}
.today :deep(p) {
  margin: 12px 0;
}
.today :deep(button),
.today :deep(select),
.today :deep(input:not([type='range'])) {
  font: inherit;
  font-size: 0.87rem;
  border: 1px solid var(--border-primary-color);
  border-radius: 10px;
  background: var(--bg-primary-color);
  color: inherit;
  padding: 9px 13px;
  max-width: 100%;
  min-width: 0;
}
.today :deep(button),
.today :deep(select) {
  cursor: pointer;
}
.today :deep(button:hover),
.today :deep(button[aria-pressed='true']),
.go,
a {
  color: var(--fg-accent-color);
  border-color: var(--fg-accent-color);
}
.today :deep(button.primary) {
  color: var(--bg-primary-color);
  background: var(--fg-accent-color);
  border-color: var(--fg-accent-color);
  font-weight: 600;
}
.presets {
  margin: 18px 0 12px;
}
.progress {
  margin-top: 22px;
  gap: 16px;
}
progress {
  flex: 1;
  min-width: 70px;
  height: 10px;
  accent-color: var(--fg-accent-color);
}
article {
  padding: 18px 0;
  border-top: 1px solid var(--border-secondary-color);
}
article:first-of-type {
  margin-top: 18px;
}
article > div:first-child {
  flex: 1 1 200px;
  min-width: 0;
}
article small {
  margin: 4px 0;
}
@media (max-width: 540px) {
  article .tools,
  .heading {
    width: 100%;
  }
  .tools {
    gap: 6px;
  }
  article .tools span {
    margin-right: auto;
  }
  .today :deep(button),
  .today :deep(select) {
    padding: 9px;
    font-size: 0.82rem;
  }
}
</style>
