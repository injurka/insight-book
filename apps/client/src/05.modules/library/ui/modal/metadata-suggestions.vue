<script setup lang="ts">
import type { Suggestions } from '../../lib/metadata'
import type { Book } from '~/01.shared/types/models'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRepos } from '~/00.plugins/di'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitCheckbox } from '~/02.kit/atoms/kit-checkbox/ui'
import { existingVolume, matchMetadata } from '../../lib/metadata'

interface Props { books: Book[] }
type Field = keyof Suggestions

const props = defineProps<Props>()
const draft = defineModel<Partial<Book>>({ required: true })

const repos = useRepos()
const network = useNetworkStore()
const { t } = useI18n()

const pending = ref(false)
const message = ref('')
const options = ref<Suggestions>({})
const fields = {
  title: 'bookTitle',
  author: 'author',
  language: 'bookLanguage',
  textDirection: 'textDirection',
  series: 'series',
  seriesNumber: 'volumeNumber',
  collection: 'collection',
} as const
const keys = Object.keys(fields) as Field[]
const selected = ref<Partial<Record<Field, boolean>>>({})

const changes = computed(() => keys.filter(key => options.value[key] !== undefined && options.value[key] !== draft.value[key]))
const patch = computed(() => Object.fromEntries(changes.value.filter(key => selected.value[key]).map(key => [key, options.value[key]])))
const duplicate = computed(() => existingVolume({ ...draft.value, ...patch.value }, props.books))

function label(key: Field) {
  const value = options.value[key]
  const directions = { v_rtl: 'dirVertical', ltr: 'dirLtr', rtl: 'dirRtl' }
  const languages = { en: 'langEn', zh: 'langZh', ja: 'langJa', ru: 'langRu' }
  let text = String(value)

  if (key === 'textDirection' && options.value.textDirection)
    text = t(`library.${directions[options.value.textDirection]}`)

  if (key === 'language' && options.value.language)
    text = t(`library.${languages[options.value.language]}`)

  return `${t(`library.${fields[key]}`)} · ${text}`
}
async function suggest() {
  const book = draft.value

  if (!book.id || pending.value)
    return

  const original = { ...book }
  pending.value = true
  message.value = ''

  try {
    const data = await repos.book.suggestMetadata(book.id)
    options.value = matchMetadata(book, data, props.books)
    selected.value = Object.fromEntries(changes.value.map(key => [key, original[key] === book[key]]))

    if (!changes.value.length)
      message.value = 'library.metadataEmpty'
  }
  catch {
    message.value = 'library.metadataError'
  }
  finally {
    pending.value = false
  }
}
function apply() {
  draft.value = { ...draft.value, ...patch.value }
  options.value = {}
}
</script>

<template>
  <div class="suggestions">
    <template v-if="changes.length">
      <KitCheckbox
        v-for="key in changes"
        :key="key"
        v-model="selected[key]"
        :label="label(key)"
      />
      <div class="actions">
        <KitBtn variant="tonal" :disabled="!Object.keys(patch).length" @click="apply">
          {{ t('library.applyMetadata') }}
        </KitBtn>
        <KitBtn variant="text" @click="options = {}">
          {{ t('library.cancelMetadata') }}
        </KitBtn>
      </div>
    </template>
    <template v-else>
      <KitBtn
        variant="tonal"
        :loading="pending"
        :disabled="network.effectiveOffline"
        @click="suggest"
      >
        {{ t('library.fillMetadata') }}
      </KitBtn>
      <small role="status">{{ t(network.effectiveOffline ? 'network.needOnline' : message || 'library.metadataHint') }}</small>
    </template>
    <small v-if="duplicate" role="alert">{{ t('library.volumeExists', { title: duplicate.title }) }}</small>
  </div>
</template>

<style scoped lang="scss">
.suggestions {
  display: grid;
  justify-items: start;
  gap: 8px;
  overflow-wrap: anywhere;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
small {
  color: var(--fg-secondary-color);
}
[role='alert'] {
  color: var(--fg-warning-color, var(--fg-accent-color));
}
</style>
