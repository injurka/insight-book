<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import type { ChapterWord } from '../model/profile'
import { Icon } from '@iconify/vue'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { KitBtn } from '~/02.kit'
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
  pageStats,
  settings,
  chapters,
  result,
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
const pageOnly = ref(0)
const preparing = ref(false)
const states = ['known', 'saved', 'weak', 'unknown'] as const

const current = computed(() => practice.value[index.value])
const chapter = computed(() => pageOnly.value ? pageStats(pageOnly.value) : chapters.value[selected.value])
const options = computed(() => {
  const parts = chapters.value.map(part => ({
    value: part.first,
    label: `${part.title || t('introChapter')} · ${t('page')} ${part.first === part.last ? part.first : `${part.first}–${part.last}`}`,
  }))

  if (parts.length === 1 && props.book.totalPages > 1) {
    for (let page = 1; page <= props.book.totalPages; page++)
      parts.push({ value: -page, label: `${t('page')} ${page}` })
  }

  return parts
})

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

watch([() => props.book.id, () => props.book.toc, () => route.query.prepare, api.scope], async (_, __, cleanup) => {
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

function select(first: number) {
  const match = chapters.value.findIndex(ch => ch.first <= first && first <= ch.last)
  selected.value = Math.max(0, match)
  preparing.value = false
  pageOnly.value = first < 0 ? -first : 0
}
function begin(count?: number, completed = new Set<string>()) {
  const size = count && count > 0 ? count : settings.value.limit
  practice.value = (chapter.value?.recommendations ?? []).filter(entry => !completed.has(entry.word)).slice(0, size)
  index.value = 0
  preparing.value = practice.value.length > 0
}
function rate(known: boolean) {
  if (!chapter.value || !current.value)
    return

  completeWord(
    props.book,
    chapter.value.first,
    current.value.word,
    known,
  )
  index.value++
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
          <select
            v-if="options.length > 1"
            class="chapter-picker"
            :value="pageOnly ? -pageOnly : chapter.first"
            :aria-label="t('chooseChapter')"
            @change="select(Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="option in options" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
          <b v-else>{{ options[0]?.label }}</b>
        </template>
        <span v-else-if="preparing">{{ pageOnly ? `${t('page')} ${pageOnly}` : chapter?.title || t('introChapter') }}</span>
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
            <h4>{{ t('suggestions') }}</h4>
            <span v-for="item in chapter.recommendations" :key="item.word" class="word">{{ item.word }} <small>×{{ item.count }}</small></span>
          </div>
          <section v-if="!preparing" class="statistics">
            <h4>{{ t('explain') }}</h4>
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
          </section>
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
  padding: 5px 9px;
  max-width: 100%;
}
small {
  color: var(--fg-secondary-color);
}
h4 {
  margin: 0;
  width: 100%;
  font-size: 0.9rem;
}
.chapter-picker {
  min-width: 0;
  flex: 1;
  padding: 9px 12px;
  border-radius: 8px;
  background: var(--bg-primary-color);
  color: var(--fg-primary-color);
  border: 1px solid var(--border-secondary-color);
  font: inherit;
  text-overflow: ellipsis;
  cursor: pointer;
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
  padding-top: 14px;
  border-top: 1px solid var(--border-secondary-color);
  gap: 12px;
}
.statistics > .ri-row {
  column-gap: 20px;
}
@media (max-width: 640px) {
  .insights {
    padding: 14px;
  }
  dl {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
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
