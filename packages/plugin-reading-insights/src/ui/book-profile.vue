<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import type { ChapterWord } from '../model/profile'
import { Icon } from '@iconify/vue'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { KitBtn, KitCollapsible, KitSelect } from '~/02.kit'
import { knownShare, useText } from '../locales'
import { useInsights } from '../model/runtime'
import PracticeWord from './practice-word.vue'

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
  completeWord,
  takeCompleted,
  error,
  loading,
} = useInsights()
const panel = useTemplateRef('panel')

const open = ref(false)
const seconds = ref(0)
const selected = ref(0)
const practice = ref<ChapterWord[]>([])
const index = ref(0)
const expanded = ref(false)
const explain = ref(false)
const limit = ref(30)
const preparing = ref(false)
const states = ['known', 'saved', 'weak', 'unknown'] as const

const current = computed(() => practice.value[index.value])
const chapter = computed(() => chapters.value[selected.value])

watch(loading, (busy, _, cleanup) => {
  if (!busy)
    return

  seconds.value = 0
  const start = Date.now()
  const timer = setInterval(() => {
    seconds.value = Math.floor((Date.now() - start) / 1000)
  }, 1000)
  cleanup(() => clearInterval(timer))
}, { immediate: true })

watch(error, (failed) => {
  if (failed)
    open.value = true
})

watch([() => props.book.id, () => route.query.prepare, api.scope], async (_, __, cleanup) => {
  let cancelled = false
  cleanup(() => {
    cancelled = true
  })
  preparing.value = false
  open.value = false
  await load(props.book, true)

  if (cancelled)
    return

  const page = Number(route.query.prepare)
  select(page || props.book.currentPage || 1)

  if (page) {
    open.value = true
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
  expanded.value = false
  limit.value = 30
}
function begin(count?: number, completed = new Set<string>()) {
  const size = count && count > 0 ? count : settings.value.limit
  practice.value = (chapter.value?.recommendations ?? []).filter(entry => !completed.has(entry.word)).slice(0, size)
  index.value = 0
  preparing.value = practice.value.length > 0
}
function rate(known: boolean) {
  completeWord(
    props.book,
    chapter.value.first,
    current.value.word,
    known,
  )
  index.value++
}
function lookup(event: MouseEvent, word: string) {
  if (event.currentTarget instanceof HTMLElement)
    void api.lookup(word, event.currentTarget)
}
</script>

<template>
  <section ref="panel" class="insights" data-testid="reading-profile">
    <button
      type="button"
      class="profile-toggle"
      :disabled="loading"
      :aria-expanded="open && !loading"
      @click="open = !open"
    >
      <Icon icon="mdi:book-open-page-variant-outline" />
      {{ t('profile') }}
      <span v-if="loading" role="status">{{ t('loading') }} {{ seconds }}{{ t('secondsUnit') }}</span>
      <Icon v-else class="chevron" :icon="open ? 'mdi:chevron-up' : 'mdi:chevron-down'" />
    </button>
    <template v-if="!loading && open">
      <div class="ri-row controls">
        <template v-if="chapter && !preparing">
          <KitSelect
            v-if="chapters.length > 1"
            class="chapter-picker"
            size="sm"
            :model-value="chapter.first"
            :aria-label="t('profile')"
            :options="chapters.map(part => ({ value: part.first, label: `${part.title || t('introChapter')} · ${part.first}–${part.last}` }))"
            @update:model-value="select(Number($event))"
          />
          <b v-else>{{ chapter.title || t('introChapter') }} · {{ chapter.first }}–{{ chapter.last }}</b>
        </template>
        <span v-else-if="preparing">{{ chapter?.title || t('introChapter') }}</span>
        <KitBtn
          v-if="!preparing"
          size="sm"
          variant="subtle"
          icon="mdi:refresh"
          :aria-label="t('refresh')"
          @click="load(book, true)"
        />
        <KitBtn
          size="sm"
          variant="subtle"
          icon="mdi:cog-outline"
          :aria-label="t('settings')"
          @click="api.openPlugin()"
        />
      </div>
      <p v-if="api.offline()">
        {{ t('offline') }}
      </p>
      <p v-if="error" role="alert">
        {{ t('error') }}
      </p>
      <template v-else-if="chapter">
        <div v-if="!preparing && chapters.length > 1 && settings.showDifficulty && chapters.some(part => part.difficulty !== 'insufficient')" class="chapter-map" :aria-label="t('name')">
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
        <p v-if="!chapter.total">
          {{ t('empty') }} <KitBtn size="sm" variant="tonal" @click="api.openReader(book.id, chapter.first)">
            {{ t('read') }}
          </KitBtn>
        </p>
        <template v-else>
          <div v-if="!preparing" class="overview">
            <div class="ri-row">
              <strong v-if="settings.showDifficulty && chapter.difficulty !== 'insufficient'" :class="chapter.difficulty">{{ t(chapter.difficulty) }}</strong>
              <span>{{ t('unique') }} · {{ chapter.words.length.toLocaleString() }}</span>
              <span v-if="settings.showTime">· ~{{ chapter.minutes }} {{ t('minute') }}</span>
            </div>
            <div class="ri-row">
              <KitBtn
                v-if="chapter.recommendations.length"
                size="sm"
                variant="solid"
                @click="begin()"
              >
                {{ t('start') }} · {{ chapter.recommendations.length }}
              </KitBtn>
              <KitBtn size="sm" variant="subtle" @click="api.openReader(book.id, chapter.first)">
                {{ t('read') }} →
              </KitBtn>
            </div>
          </div>
          <div v-if="preparing" class="practice">
            <div class="ri-row">
              <span>{{ Math.min(index + 1, practice.length) }} / {{ practice.length }}</span>
              <KitBtn size="sm" variant="subtle" @click="preparing = false">
                {{ t('back') }}
              </KitBtn>
            </div>
            <PracticeWord
              v-if="current"
              :key="current.word"
              :book="book"
              :item="current"
              @complete="rate"
            />
            <h3 v-else>
              {{ t('done') }} ✓
            </h3>
          </div>
          <div v-else-if="chapter.recommendations.length" class="ri-row">
            <span>{{ t('suggestions') }}</span>
            <span v-for="item in chapter.recommendations" :key="item.word" class="word">{{ item.word }} ×{{ item.count }}</span>
          </div>
          <template v-if="!preparing">
            <KitCollapsible v-model="explain" :title="t('explain')">
              <div class="statistics">
                <dl>
                  <div v-for="state in states" :key="state">
                    <dt>{{ t(state) }}</dt><dd>{{ chapter.counts[state].toLocaleString() }}</dd>
                  </div>
                </dl>
                <div class="ri-row">
                  <span>{{ t('total') }} · {{ chapter.total.toLocaleString() }}</span>
                  <span>{{ t('counted') }} · {{ chapter.pages }}/{{ chapter.last - chapter.first + 1 }}</span>
                  <span v-if="settings.showTime">{{ Math.round(result?.wordsPerMinute ?? 0) }} {{ t('estimated') }}</span>
                  <span v-if="settings.showPercent && chapter.difficulty !== 'insufficient'">{{ t('known') }} · {{ knownShare(chapter.counts.known, chapter.words.length) }}</span>
                </div>

                <p>{{ t('details') }}</p>

                <div v-if="chapter.hardest.length" class="ri-row">
                  {{ t('trouble') }}
                  <KitBtn
                    v-for="page in chapter.hardest"
                    :key="page"
                    size="sm"
                    variant="subtle"
                    @click="api.openReader(book.id, page)"
                  >
                    {{ page }} ↗
                  </KitBtn>
                </div>
              </div>
            </KitCollapsible>
            <KitBtn
              variant="tonal"
              size="sm"
              :append-icon="expanded ? 'mdi:chevron-up' : 'mdi:chevron-down'"
              :aria-expanded="expanded"
              @click="expanded = !expanded; limit = 30"
            >
              {{ t('words') }} · {{ chapter.words.length.toLocaleString() }}
            </KitBtn>
            <div v-if="expanded">
              <div v-for="item in chapter.words.slice(0, limit)" :key="item.word" class="ri-row word-row">
                <b>{{ item.word }} ×{{ item.count }}</b>
                <span>{{ item.translation }} · {{ t(item.status) }}</span>
                <KitBtn
                  v-if="!api.offline()"
                  size="sm"
                  variant="subtle"
                  @click="lookup($event, item.word)"
                >
                  {{ t('lookup') }}
                </KitBtn>
                <KitBtn
                  v-if="item.status !== 'known'"
                  size="sm"
                  variant="subtle"
                  @click="mark(item.word, 'known')"
                >
                  {{ t('know') }}
                </KitBtn>
                <KitBtn
                  v-if="journal.marks[manualKey(item.word)] && journal.marks[manualKey(item.word)].value === 'known'"
                  size="sm"
                  variant="subtle"
                  @click="mark(item.word, 'auto')"
                >
                  {{ t('reset') }}
                </KitBtn>
              </div>
              <KitBtn
                v-if="limit < chapter.words.length"
                size="sm"
                variant="subtle"
                @click="limit += 30"
              >
                {{ t('more') }}
              </KitBtn>
            </div>
          </template>
        </template>
      </template>
    </template>
  </section>
</template>

<style scoped>
.insights {
  display: grid;
  gap: 14px;
  grid-template-columns: minmax(0, 1fr);
  background: var(--bg-secondary-color);
  padding: 16px 24px;
  border: 1px solid var(--border-secondary-color);
  border-radius: 12px;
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
.controls {
  flex-wrap: nowrap;
}
.controls > span {
  margin-right: auto;
}
.profile-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fg-primary-color);
  font: inherit;
  font-size: 1.2rem;
  text-align: left;
  cursor: pointer;
  &:disabled {
    cursor: wait;
    opacity: 1;
  }
  &:enabled:hover {
    color: var(--fg-accent-color);
  }
  svg {
    flex-shrink: 0;
  }
  span,
  .chevron {
    margin-left: auto;
    color: var(--fg-secondary-color);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .chevron {
    font-size: 1.5rem;
  }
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
.chapter-picker {
  min-width: 0;
  flex: 1 1 0;
  text-overflow: ellipsis;
}
.word {
  cursor: default;
  padding: 5px 8px;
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
  grid-template-columns: repeat(4, minmax(0, 1fr));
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
.overview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--border-secondary-color);
}
.statistics {
  display: grid;
  gap: 8px;
}
@media (max-width: 640px) {
  dl {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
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
.practice .ri-row {
  justify-content: center;
}
.practice .ri-row:first-child {
  justify-content: space-between;
}
</style>
