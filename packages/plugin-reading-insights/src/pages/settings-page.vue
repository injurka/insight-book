<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import { computed, ref, shallowRef, watch } from 'vue'
import { KitBtn, KitCheckbox, KitInput, KitPageHeader } from '~/02.kit'
import { knownShare, useText } from '../locales'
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
const groups = [
  { title: 'display', keys: ['showDifficulty', 'showPercent', 'showTime'] },
  { title: 'practice', keys: ['today'] },
  { title: 'calculation', keys: ['fsrs', 'hideNames'] },
] as const
const query = ref('')
const limit = ref(6)

const ranking = computed(() => books.value.map((book) => {
  const values = Object.entries(journal.value.history)
    .filter(([id, row]) => id.startsWith(`${book.id}:`) && row.language === book.language)
    .map(([, row]) => row)
    .sort((a, b) => b.at - a.at)
  const latest = values[0]
  const first = values.at(-1)

  return { book, latest, first: values.length > 1 ? first : undefined, score: latest?.unique ? latest.known / latest.unique : -1 }
}).sort((a, b) => b.score - a.score))
const matches = computed(() => ranking.value.filter(({ book }) => book.title.toLowerCase().includes(query.value.trim().toLowerCase())))

watch(query, () => {
  limit.value = 6
})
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
    <KitPageHeader :title="t('name')" :subtitle="t('intro')">
      <template #navigation>
        <KitBtn
          icon="mdi:arrow-left"
          variant="subtle"
          :aria-label="t('library')"
          @click="$router.push('/')"
        />
      </template>
    </KitPageHeader>
    <div class="columns">
      <section @change="journal.changed = Date.now()">
        <div v-for="group in groups" :key="group.title" class="group">
          <h2>{{ t(group.title) }}</h2>
          <KitCheckbox
            v-for="key in group.keys"
            :key="key"
            v-model="settings[key]"
            :label="t(key)"
            @update:model-value="journal.changed = Date.now()"
          />
          <label v-if="group.title === 'practice'">{{ t('limit') }}<KitInput
            size="sm"
            type="number"
            min="1"
            max="30"
            :model-value="settings.limit"
            @change="setNumber($event, 'limit')"
          /></label>
          <label v-if="group.title === 'calculation'">{{ t('speed') }}<KitInput
            size="sm"
            type="number"
            min="10"
            max="1000"
            :model-value="settings.speed"
            @change="setNumber($event, 'speed')"
          /></label>
        </div>
        <KitBtn
          v-if="status === 'error'"
          variant="subtle"
          size="sm"
          type="button"
          @click="sync"
        >
          {{ t('retry') }}
        </KitBtn>
      </section>
      <section>
        <h2>{{ t('recommend') }}</h2>
        <p>{{ t('historyHint') }}</p>
        <KitInput
          v-if="ranking.length > 6"
          v-model="query"
          size="sm"
          prepend-icon="mdi:magnify"
          :placeholder="t('search')"
          :aria-label="t('search')"
        />
        <p v-if="!matches.length && query">
          {{ t('noResults') }}
        </p>
        <button
          v-for="{ book, first, latest } in matches.slice(0, limit)"
          :key="book.id"
          class="book"
          type="button"
          @click="api.openBook(book.id)"
        >
          <small>{{ book.language.toUpperCase() }}</small>
          <span>{{ book.title }}</span>
          <strong v-if="latest"><template v-if="first">{{ knownShare(first.known, first.unique) }} → </template>{{ knownShare(latest.known, latest.unique) }}</strong>
          <strong v-else>↗</strong>
        </button>
        <KitBtn
          v-if="matches.length > limit"
          size="sm"
          variant="tonal"
          @click="limit += 6"
        >
          {{ t('more') }}
        </KitBtn>
        <h2 v-if="Object.keys(journal.pace).length">
          {{ t('paceTitle') }}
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
h2 {
  margin: 0 0 10px;
  font-size: 1.05rem;
}
p {
  font-size: 0.86rem;
  line-height: 1.5;
  color: var(--fg-secondary-color);
}
.group + .group,
.book + h2 {
  border-top: 1px solid var(--border-secondary-color);
  margin-top: 14px;
  padding-top: 16px;
}

.columns {
  margin-top: 24px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20px;
  align-items: start;
}
section {
  min-width: 0;
  border: 1px solid var(--border-secondary-color);
  background: var(--bg-secondary-color);
  padding: clamp(14px, 2vw, 20px);
  border-radius: 14px;
}
label,
.kit-checkbox,
.book {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 0;
  font-size: 0.88rem;
}
label {
  justify-content: space-between;
}
label :deep(.kit-input-wrapper) {
  width: 90px;
  flex-shrink: 0;
}
label :deep(input) {
  appearance: textfield;
  text-align: center;
}
label :deep(input::-webkit-inner-spin-button) {
  appearance: none;
}
.book {
  width: 100%;
  text-align: left;
  border: 0;
  border-bottom: 1px solid var(--border-secondary-color);
  background: transparent;
  cursor: pointer;
  font-family: inherit;
  color: inherit;
  padding: 14px 0;
}
.book span {
  flex: 1;
  overflow-wrap: anywhere;
}
.book strong,
.book:hover {
  color: var(--fg-accent-color);
}
.book small {
  padding: 4px 6px;
  border-radius: 6px;
  background: var(--bg-primary-color);
  color: var(--fg-secondary-color);
}
.book + .kit-btn {
  margin-top: 12px;
}
@media (max-width: 750px) {
  .columns {
    grid-template-columns: 1fr;
  }
}
</style>
