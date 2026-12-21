<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import { computed, shallowRef, watch } from 'vue'
import { useText } from '../locales'
import { useInsights } from '../model/runtime'

const {
  api,
  settings,
  journal,
  status,
  sync,
} = useInsights()
const t = useText()
const books = shallowRef<LearningBook[]>([])
const toggles = ['showDifficulty', 'showPercent', 'showTime', 'prompt', 'fsrs', 'hideNames', 'today'] as const
const ranking = computed(() => books.value.map((book) => {
  const values = Object.entries(journal.value.history)
    .filter(([id, row]) => id.startsWith(`${book.id}:`) && row.language === book.language)
    .map(([, row]) => row)
    .sort((a, b) => b.at - a.at)
  const percentages = values.map(value => Math.round(value.known / value.unique * 100))

  return { book, percentages, first: percentages.at(-1), latest: percentages[0] }
}).sort((a, b) => (b.latest ?? -1) - (a.latest ?? -1)))

watch(api.scope, async (id) => {
  books.value = []

  if (id) {
    const shelf = await api.books().catch(() => [])

    if (api.scope() === id)
      books.value = shelf
  }
}, { immediate: true })

function setNumber(event: Event, field: 'limit' | 'speed') {
  const input = event.target as HTMLInputElement
  const value = Math.max(Number(input.min), Math.min(Number(input.max), Math.round(Number(input.value) || 0)))
  input.value = String(value)
  settings.value[field] = value
}
</script>

<template>
  <main class="insights-settings">
    <RouterLink to="/">← {{ t('library') }}</RouterLink>
    <h1>{{ t('name') }}</h1>
    <p>{{ t('intro') }}</p>
    <div class="columns">
      <section @change="journal.changed = Date.now()">
        <h2>{{ t('settings') }}</h2>
        <label v-for="key in toggles" :key="key">
          {{ t(key) }}
          <input v-model="settings[key]" type="checkbox">
        </label>
        <label>{{ t('limit') }}<input
          type="number"
          min="1"
          max="30"
          :value="settings.limit"
          @change="setNumber($event, 'limit')"
        ></label>
        <label>{{ t('speed') }}<input
          type="number"
          min="10"
          max="1000"
          :value="settings.speed"
          @change="setNumber($event, 'speed')"
        ></label>
        <p>{{ t('details') }}</p>
        <button v-if="status === 'error'" type="button" @click="sync">
          {{ t('retry') }}
        </button>
      </section>
      <section>
        <h2>{{ t('recommend') }}</h2>
        <p>{{ t('historyHint') }}</p>
        <button
          v-for="{ book, percentages, first, latest } in ranking"
          :key="book.id"
          type="button"
          @click="api.openBook(book.id)"
        >
          <span>{{ book.title }}<small>{{ book.language.toUpperCase() }}</small></span>
          <strong v-if="percentages.length"><template v-if="percentages.length > 1">{{ first }}% → </template>{{ latest }}%</strong>
          <strong v-else>↗</strong>
        </button>
        <h2 v-if="Object.keys(journal.pace).length">
          {{ t('history') }}
        </h2>
        <p v-for="(sample, language) in journal.pace" :key="language">
          {{ language.toUpperCase() }} · {{ Math.round(60 * sample.tokens / sample.seconds) }} {{ t('estimated') }}
        </p>
      </section>
    </div>
  </main>
</template>

<style scoped>
.insights-settings {
  margin: 0 auto;
  max-width: 1100px;
  padding: 24px clamp(14px, 4vw, 48px) 90px;
  color: var(--fg-primary-color);
}
a,
strong {
  color: var(--fg-accent-color);
}
h1 {
  font-size: clamp(1.6rem, 4vw, 2.4rem);
  margin: 24px 0 0;
}
h2 {
  font-size: 1.12rem;
}
p,
small {
  color: var(--fg-secondary-color);
  font-size: 0.86rem;
  line-height: 1.6;
}
.columns {
  margin-top: 24px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20px;
  align-items: start;
}
section {
  padding: 8px 20px 20px;
  border-radius: 18px;
  background: var(--bg-secondary-color);
  border: 1px solid var(--border-secondary-color);
  min-width: 0;
}
label,
button {
  display: flex;
  gap: 14px;
  align-items: center;
  justify-content: space-between;
  min-height: 46px;
  border: none;
  border-bottom: 1px solid var(--border-secondary-color);
  padding: 10px 0;
  background: none;
  font: inherit;
  font-size: 0.88rem;
  cursor: pointer;
  color: inherit;
}
button {
  width: 100%;
  text-align: left;
  overflow-wrap: anywhere;
}
small {
  display: block;
  font-size: 0.7rem;
}
strong {
  flex-shrink: 0;
}
input {
  accent-color: var(--fg-accent-color);
  min-width: 20px;
  height: 20px;
}
input[type='number'] {
  width: 76px;
  height: 32px;
  border-radius: 7px;
  padding: 4px;
  background: var(--bg-primary-color);
  color: inherit;
  border: 1px solid var(--border-primary-color);
}
@media (max-width: 750px) {
  .columns {
    grid-template-columns: 1fr;
  }
}
</style>
