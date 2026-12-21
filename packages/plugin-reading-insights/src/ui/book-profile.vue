<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import type { ChapterWord } from '../model/profile'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useText } from '../locales'
import { useInsights } from '../model/runtime'

interface Props {
  book: LearningBook
}

const props = defineProps<Props>()

const route = useRoute()
const t = useText()
const {
  api,
  load,
  journal,
  settings,
  chapters,
  result,
  mark,
  takeCompleted,
  error,
  loading,
} = useInsights()
const panel = useTemplateRef('panel')

const selected = ref(0)
const practice = ref<ChapterWord[]>([])
const index = ref(0)
const revealed = ref(false)
const limit = ref(30)
const preparing = ref(false)
const states = ['known', 'learning', 'weak', 'unknown'] as const

const current = computed(() => practice.value[index.value])
const chapter = computed(() => chapters.value[selected.value])

watch([() => props.book.id, () => route.query.prepare, api.scope], async (_, __, cleanup) => {
  let cancelled = false
  cleanup(() => {
    cancelled = true
  })
  preparing.value = false
  await load(props.book, true)

  if (cancelled)
    return

  const page = Number(route.query.prepare)
  select(page || props.book.currentPage || 1)

  if (page) {
    begin(Number(route.query.limit), takeCompleted(props.book.id, page))
    await nextTick()
    panel.value?.scrollIntoView({ block: 'center' })
  }
}, { immediate: true })

const manualKey = (word: string) => `${props.book.language.split('-')[0].toLowerCase()}:${word}`
function select(first: number) {
  const match = chapters.value.findIndex(ch => ch.first <= first && first <= ch.last)
  selected.value = Math.max(0, match)
  preparing.value = false
  limit.value = 30
}
function begin(count?: number, completed = new Set<string>()) {
  const size = count && count > 0 ? count : settings.value.limit
  practice.value = (chapter.value?.recommendations ?? []).filter(entry => !completed.has(entry.word)).slice(0, size)
  index.value = 0
  revealed.value = false
  preparing.value = practice.value.length > 0
}
function rate(known: boolean) {
  const word = current.value.word
  mark(word, known ? 'known' : 'learning')
  api.report(`${props.book.id}-${chapter.value.first}`, props.book.language, word)
  revealed.value = false
  index.value++
}
function lookup(event: MouseEvent, word: string) {
  if (event.currentTarget instanceof HTMLElement)
    void api.lookup(word, event.currentTarget)
}
</script>

<template>
  <section ref="panel" class="insights" data-testid="reading-profile">
    <div class="ri-row">
      <h3>{{ t('profile') }}</h3>
      <button type="button" :disabled="loading" @click="load(book, true)">
        {{ t('refresh') }}
      </button>
      <button type="button" @click="api.openPlugin()">
        {{ t('settings') }}
      </button>
    </div>
    <p v-if="api.offline()">
      {{ t('offline') }}
    </p>
    <p v-if="loading" role="status">
      {{ t('loading') }}
    </p>
    <p v-else-if="error" role="alert">
      {{ t('error') }}
    </p>
    <template v-else-if="chapter">
      <div v-if="chapters.length > 1" class="chapter-map" :aria-label="t('name')">
        <button
          v-for="part in chapters"
          :key="part.first"
          type="button"
          :class="settings.showDifficulty ? part.difficulty : undefined"
          :aria-label="part.title || t('introChapter')"
          :aria-pressed="part.first === chapter.first"
          :title="settings.showDifficulty ? [part.title, t(part.difficulty)].join(' · ') : part.title"
          @click="select(part.first)"
        />
      </div>
      <div class="ri-row">
        <select :value="chapter.first" :aria-label="t('profile')" @change="select(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="part in chapters" :key="part.first" :value="part.first">
            {{ part.title || t('introChapter') }} · {{ part.first }}–{{ part.last }}
          </option>
        </select>
        <span>{{ t('counted') }} · {{ chapter.pages }}/{{ chapter.last - chapter.first + 1 }}</span>
      </div>
      <p v-if="!chapter.total">
        {{ t('empty') }}
      </p>
      <template v-else>
        <div class="ri-row">
          <strong v-if="settings.showDifficulty" :class="chapter.difficulty">{{ t(chapter.difficulty) }}</strong>
          <strong v-if="settings.showPercent">{{ t('known') }} · {{ chapter.percent }}%</strong>
          <span v-if="settings.showTime">~{{ chapter.minutes }} {{ t('minute') }} · {{ Math.round(result?.wordsPerMinute ?? 0) }} {{ t('estimated') }}</span>
        </div>
        <dl>
          <div><dt>{{ t('total') }}</dt><dd>{{ chapter.total }}</dd></div>
          <div><dt>{{ t('unique') }}</dt><dd>{{ chapter.words.length }}</dd></div>
          <div v-for="state in states" :key="state">
            <dt>{{ t(state) }}</dt><dd>{{ chapter.counts[state] }}</dd>
          </div>
        </dl>
        <p>{{ t('details') }}</p>
        <div v-if="chapter.hardest.length" class="ri-row">
          {{ t('trouble') }}
          <button
            v-for="page in chapter.hardest"
            :key="page"
            type="button"
            @click="api.openReader(book.id, page)"
          >
            {{ page }} ↗
          </button>
        </div>
        <div v-if="preparing" class="practice">
          <div class="ri-row">
            <span>{{ Math.min(index + 1, practice.length) }} / {{ practice.length }}</span>
            <button type="button" @click="preparing = false">
              {{ t('back') }}
            </button>
          </div>
          <template v-if="current">
            <h2>{{ current.word }}</h2>
            <span>{{ t(current.status) }} · ×{{ current.count }} · {{ t('page') }} {{ current.page }}</span>
            <p v-if="revealed">
              {{ current.translation }}
            </p>
            <div class="ri-row">
              <button v-if="current.translation && !revealed" type="button" @click="revealed = true">
                {{ t('reveal') }}
              </button>
              <button v-else-if="!api.offline()" type="button" @click="lookup($event, current.word)">
                {{ t('lookup') }}
              </button>
              <button type="button" @click="api.openReader(book.id, current.page)">
                {{ t('read') }} ↗
              </button>
            </div>
            <div class="ri-row">
              <button type="button" @click="rate(false)">
                {{ t('study') }}
              </button>
              <button type="button" class="primary" @click="rate(true)">
                {{ t('know') }}
              </button>
            </div>
          </template>
          <h3 v-else>
            {{ t('done') }} ✓
          </h3>
        </div>
        <div v-else class="ri-row">
          <span v-for="item in chapter.recommendations" :key="item.word" class="word">{{ item.word }} ×{{ item.count }}</span>
        </div>
        <details @toggle="limit = 30">
          <summary>{{ t('words') }} · {{ chapter.words.length }}</summary>
          <div v-for="item in chapter.words.slice(0, limit)" :key="item.word" class="ri-row word-row">
            <b>{{ item.word }} ×{{ item.count }}</b>
            <span>{{ item.translation }} · {{ t(item.status) }}</span>
            <button v-if="!api.offline()" type="button" @click="lookup($event, item.word)">
              {{ t('lookup') }}
            </button>
            <button v-if="item.status !== 'known'" type="button" @click="mark(item.word, 'known')">
              {{ t('know') }}
            </button>
            <button v-if="item.status !== 'learning'" type="button" @click="mark(item.word, 'learning')">
              {{ t('study') }}
            </button>
            <button v-if="journal.marks[manualKey(item.word)] && journal.marks[manualKey(item.word)].value !== 'auto'" type="button" @click="mark(item.word, 'auto')">
              {{ t('reset') }}
            </button>
          </div>
          <button v-if="limit < chapter.words.length" type="button" @click="limit += 30">
            {{ t('more') }}
          </button>
        </details>
      </template>
      <div class="ri-row">
        <button
          v-if="!preparing && chapter.recommendations.length"
          type="button"
          class="primary"
          @click="begin()"
        >
          {{ t('start') }} · {{ chapter.recommendations.length }}
        </button>
        <button type="button" @click="api.openReader(book.id, chapter.first)">
          {{ t('read') }} →
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.insights {
  display: grid;
  gap: 14px;
  grid-template-columns: minmax(0, 1fr);
  background: var(--bg-secondary-color);
  padding: clamp(12px, 3vw, 24px);
  border: 1px solid var(--border-secondary-color);
  border-radius: 18px;
  font-size: 0.88rem;
  overflow-wrap: anywhere;
}
.ri-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
h3,
b {
  margin: 0 auto 0 0;
}
h3 {
  font-size: 1.13rem;
}
p,
span,
dt {
  color: var(--fg-secondary-color);
  font-size: 0.8rem;
}
p {
  margin: 0;
  line-height: 1.55;
}
button,
select,
.word {
  background: var(--bg-tertiary-color);
  color: var(--fg-primary-color);
  border: 1px solid var(--border-secondary-color);
  border-radius: 10px;
  padding: 8px 12px;
  font: inherit;
  cursor: pointer;
  max-width: 100%;
  min-width: 0;
}
button:hover,
select:hover {
  border-color: var(--fg-accent-color);
}
select {
  flex: 1 1 190px;
  text-overflow: ellipsis;
}
.word {
  cursor: default;
  padding: 5px 8px;
}
.primary {
  background: var(--fg-accent-color);
  color: var(--bg-primary-color);
  font-weight: 700;
}
.chapter-map {
  display: flex;
  gap: 4px;
  padding: 4px;
  overflow-x: auto;
}
.chapter-map button {
  flex: 1;
  padding: 0;
  min-width: 10px;
  border: 0;
  height: 18px;
  background: currentColor;
  opacity: 0.6;
  border-radius: 4px;
}
.chapter-map button[aria-pressed='true'] {
  outline: 2px solid currentColor;
  outline-offset: 2px;
  opacity: 1;
}
.easy {
  color: var(--fg-success-color, #299764);
}
.medium {
  color: var(--fg-warning-color, #c18b21);
}
.hard {
  color: var(--fg-error-color, #cf594e);
}
.insufficient {
  color: var(--fg-secondary-color);
}
dl {
  display: grid;
  margin: 0;
  grid-template-columns: repeat(auto-fit, minmax(104px, 1fr));
  gap: 8px;
}
dl div,
.practice {
  padding: 12px;
  border-radius: 12px;
  background: var(--bg-primary-color);
}
dd {
  font-weight: 650;
  font-size: 1.2rem;
  margin: 6px 0 0;
}
summary {
  cursor: pointer;
  color: var(--fg-accent-color);
}
.word-row {
  padding: 8px 0;
  border-bottom: 1px solid var(--border-secondary-color);
}
.practice {
  display: grid;
  gap: 12px;
  text-align: center;
}
.practice h2 {
  font-size: 1.8rem;
  margin: 4px 0;
}
.practice .ri-row {
  justify-content: center;
}
.practice .ri-row:first-child {
  justify-content: space-between;
}
</style>
