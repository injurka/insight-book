<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { KitAlert, KitBtn, KitProgress, KitSelect } from '~/02.kit'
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

function selectLanguage(value: string) {
  journal.value = {
    ...journal.value,
    settings: { ...settings.value, language: value, bookId: 0 },
    changed: Date.now(),
  }
}
function retry() {
  if (status.value === 'error')
    void sync()

  if (failed.value)
    reload()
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
        <KitSelect
          v-if="panel !== 'settings'"
          class="language"
          size="sm"
          :model-value="language"
          :aria-label="t('language')"
          :options="languages.map(value => ({ value, label: value.toUpperCase() }))"
          @update:model-value="selectLanguage(String($event))"
        />
        <KitBtn
          v-for="name in ['history', 'settings']"
          :key="name"
          size="sm"
          variant="subtle"
          :aria-pressed="panel === name"
          @click="panel = panel === name ? 'plan' : name"
        >
          {{ t(panel === name ? 'close' : name) }}
        </KitBtn>
      </div>
    </header>
    <div class="heading">
      <div><small>{{ label }}</small><h1>{{ t('name') }}</h1></div>
      <span v-if="streak">{{ t('streak') }} · {{ streak }}</span>
    </div>

    <p v-if="api.offline()" role="status">
      {{ t('noConnection') }}
    </p>
    <KitAlert v-else-if="status === 'error' || (failed && panel === 'plan')" variant="error" class="notice">
      <span>{{ status === 'error' ? t('syncError') : '' }} {{ failed && panel === 'plan' ? t('error') : '' }}</span>
      <KitBtn size="sm" variant="subtle" @click="retry">
        {{ t('retry') }}
      </KitBtn>
    </KitAlert>
    <PreferencesPanel v-if="panel === 'settings'" :books="books" @close="panel = 'plan'" />
    <ActivityHistory v-else-if="panel === 'history'" :key="language" />
    <template v-else>
      <section class="today-panel focus">
        <template v-if="day?.ended">
          <h2>✓ {{ t('finished') }}</h2>
          <p>{{ t('done') }} · {{ summary.completed }} · {{ Math.round(summary.seconds / 60) }} {{ t('min') }}</p>
          <KitBtn size="sm" variant="subtle" @click="update({ ended: false })">
            {{ t('again') }}
          </KitBtn>
        </template>
        <template v-else>
          <h2>{{ t('question') }}</h2>
          <div class="presets">
            <KitBtn
              v-for="value in [5, 15, 30, 60]"
              :key="value"
              size="sm"
              :variant="!day?.light && minutes === value ? 'solid' : 'subtle'"
              :aria-pressed="!day?.light && minutes === value"
              @click="changeTime(value)"
            >
              {{ value }} {{ t('min') }}
            </KitBtn>
            <KitBtn
              size="sm"
              :variant="!!day?.light ? 'solid' : 'subtle'"
              :aria-pressed="!!day?.light"
              @click="changeTime(5, true)"
            >
              {{ t('light') }}
            </KitBtn>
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
            <div class="meter">
              <div><span>{{ t('progress') }}</span><strong>{{ percent }}%</strong></div>
              <KitProgress :value="percent" :label="t('progress')" />
            </div>
            <KitBtn
              v-if="next"
              size="sm"
              variant="solid"
              append-icon="mdi:arrow-right"
              @click="begin(next)"
            >
              {{ t(summary.completed || active ? 'resume' : 'start') }}
            </KitBtn>
            <span v-else-if="percent === 100">✓ {{ t('done') }}</span>
          </div>
          <p v-else>
            {{ t('empty') }} <RouterLink to="/">{{ t('library') }} →</RouterLink>
          </p>
        </template>
      </section>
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
            <KitBtn
              v-else-if="row.skipped"
              size="sm"
              variant="subtle"
              @click="start(row)"
            >
              {{ t('restore') }}
            </KitBtn>
            <template v-else>
              <KitBtn size="sm" variant="text" @click="start(row, true)">
                {{ t('skip') }}
              </KitBtn>
              <KitBtn
                size="sm"
                variant="tonal"
                append-icon="mdi:arrow-right"
                @click="begin(row)"
              >
                {{ t(row.completed ? 'resume' : 'start') }}
              </KitBtn>
            </template>
          </div>
        </article>
        <KitBtn size="sm" variant="text" @click="stop">
          {{ t('stop') }}
        </KitBtn>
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
.notice,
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
  margin: 20px 0 16px;
}
.heading span,
.tools span {
  font-size: 0.86rem;
  font-variant-numeric: tabular-nums;
}
.today :deep(.today-panel) {
  padding: clamp(14px, 2vw, 20px);
  background: var(--bg-secondary-color);
  border: 1px solid var(--border-secondary-color);
  border-radius: 14px;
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
a {
  color: var(--fg-accent-color);
  text-decoration: none;
}
.notice {
  margin-bottom: 16px;
  font-size: 0.85rem;
  color: var(--fg-secondary-color);
}
.language {
  width: 5rem;
}
.meter {
  flex: 1 1 160px;
}
.meter > div {
  display: flex;
  justify-content: space-between;
  margin-bottom: 7px;
  font-size: 0.84rem;
  color: var(--fg-secondary-color);
}
.meter strong {
  color: var(--fg-primary-color);
}
.presets {
  margin: 18px 0 12px;
}
.progress {
  margin-top: 22px;
  gap: 16px;
}
article {
  padding: 14px 0;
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
  .presets {
    gap: 6px;
  }
}
</style>
