<script setup lang="ts">
import type { LearningBook } from '@injurka/insight-book-plugin-api'
import type { ChapterWord } from '../model/profile'
import { onScopeDispose, ref } from 'vue'
import { KitBtn } from '~/02.kit'
import { useText } from '../locales'
import { useInsights } from '../model/runtime'

interface Props {
  book: LearningBook
  item: ChapterWord
  inReader?: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{ complete: [known: boolean] }>()

const { api, added } = useInsights()
const t = useText()

const translation = ref(props.item.translation ?? '')
const context = ref('')
const translating = ref(false)
const finding = ref(false)
const missingContext = ref(false)
const saving = ref(false)
const failed = ref(false)
const controller = new AbortController()
const { signal } = controller

async function translate() {
  translating.value = true

  try {
    translation.value = await api.translateWord(props.book, props.item.word, signal)
  }
  catch {
    translation.value = ''
  }
  finally {
    translating.value = false
  }
}
async function showContext() {
  missingContext.value = false
  finding.value = true

  try {
    context.value = await api.wordContext(
      props.book,
      props.item.page,
      [props.item.word, ...props.item.forms ?? []],
      signal,
    )
  }
  catch {
    context.value = ''
  }
  finally {
    finding.value = false
  }

  missingContext.value = !context.value

  if (!props.inReader && !signal.aborted && !context.value)
    await api.openReader(props.book.id, props.item.page)
}
async function save() {
  if (saving.value || !translation.value)
    return

  saving.value = true
  failed.value = false

  try {
    const saved = await api.addStudyWord(
      props.book,
      props.item.word,
      translation.value,
      context.value,
    )

    if (!signal.aborted) {
      added.value.set(props.item.word, saved)
      emit('complete', false)
    }
  }
  catch {
    failed.value = true
  }
  finally {
    saving.value = false
  }
}

onScopeDispose(() => controller.abort())

if (!translation.value)
  void translate()
</script>

<template>
  <h2>{{ item.word }}</h2>
  <div class="meaning" role="status">
    <template v-if="translating">
      {{ t('translating') }}
    </template>
    <template v-else-if="translation">
      {{ translation }}
    </template>
    <template v-else>
      {{ t('noTranslation') }}
      <KitBtn size="sm" variant="subtle" @click="translate">
        {{ t('refresh') }}
      </KitBtn>
    </template>
  </div>
  <div v-if="!inReader || !context" class="options">
    <span>×{{ item.count }}</span>
    <KitBtn
      v-if="!context"
      size="sm"
      variant="subtle"
      :loading="finding"
      @click="showContext"
    >
      {{ t('context') }}
    </KitBtn>
    <KitBtn
      v-if="!inReader"
      size="sm"
      variant="subtle"
      @click="api.openReader(book.id, item.page)"
    >
      {{ t('page') }} {{ item.page }} ↗
    </KitBtn>
  </div>
  <blockquote v-if="context">
    {{ context }}
  </blockquote>
  <small v-else-if="missingContext && inReader" role="status">{{ t('noContext') }}</small>
  <div class="options">
    <KitBtn
      v-if="item.inDictionary || (!translating && !translation)"
      size="sm"
      variant="tonal"
      @click="emit('complete', false)"
    >
      {{ t('next') }}
    </KitBtn>
    <KitBtn
      v-else
      size="sm"
      variant="tonal"
      :loading="saving"
      :disabled="translating"
      @click="save"
    >
      {{ t('add') }}
    </KitBtn>
    <KitBtn
      size="sm"
      variant="solid"
      :disabled="saving"
      @click="emit('complete', true)"
    >
      {{ t('know') }}
    </KitBtn>
  </div>
  <small v-if="failed" role="alert">{{ t('saveError') }}</small>
  <small v-else-if="item.inDictionary">{{ t('alreadyAdded') }}</small>
  <small v-else-if="translation">{{ t('srsHint') }}</small>
</template>

<style scoped>
h2 {
  font-size: 1.8rem;
  margin: 4px 0 0;
}
.meaning {
  font-size: 1.1rem;
}
.options {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
}
small,
span {
  color: var(--fg-secondary-color);
}
blockquote {
  margin: 0 auto;
  max-width: 55ch;
  line-height: 1.55;
  text-align: start;
  border-inline-start: 2px solid var(--fg-accent-color);
  padding-inline-start: 12px;
}
</style>
