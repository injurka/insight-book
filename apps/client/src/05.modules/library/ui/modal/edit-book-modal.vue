<script setup lang="ts">
import type { BookEdit } from '../../composables/use-edit-book-form'
import type { Book } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { isBookPublished, UpdateBookSchema } from '@injurka/insight-book-contracts'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from '~/01.shared/composables/use-toast'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitCheckbox } from '~/02.kit/atoms/kit-checkbox/ui'
import { KitImage } from '~/02.kit/atoms/kit-image/ui'
import { KitInput } from '~/02.kit/atoms/kit-input/ui'
import { KitSelect } from '~/02.kit/molecules/kit-select/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { useNetworkStore } from '~/03.domain/network'
import { useAuthStore } from '~/03.domain/session'
import { useEditBookForm } from '../../composables/use-edit-book-form'
import { useMetadataSuggestions } from '../../composables/use-metadata-suggestions'
import { useLibraryStore } from '../../store/library.store'
import MetadataSuggestion from './metadata-suggestion.vue'
import PublishRequestBlock from './publish-request-block.vue'

type PublishStatus = NonNullable<Book['publicStatus']>

interface Props {
  book: Book | null
  saving?: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'save', payload: BookEdit): void
  (e: 'delete', bookId: number): void
}>()
const visible = defineModel<boolean>('visible', { required: true })

const store = useLibraryStore()
const networkStore = useNetworkStore()
const toast = useToast()
const authStore = useAuthStore()
const { t } = useI18n()
const {
  editCoverInput,
  editingBook,
  onEditCoverChange,
  handleSave,
  handleDelete,
} = useEditBookForm(toRef(props, 'book'), visible, emit)

const {
  options,
  selected,
  changes,
  patch,
  duplicate,
  pending,
  message,
  suggest,
  apply,
  clear,
} = useMetadataSuggestions(editingBook, () => store.books, visible)

const isPublishLoading = ref(false)

const bookLanguageOptions = computed(() => [
  { label: t('library.langEn'), value: 'en' },
  { label: t('library.langZh'), value: 'zh' },
  { label: t('library.langRu'), value: 'ru' },
  { label: t('library.langJa'), value: 'ja' },
])
const statusOptions = computed(() => [
  { label: t('library.statusReading'), value: 'reading' },
  { label: t('library.statusToRead'), value: 'to-read' },
  { label: t('library.statusRead'), value: 'have-read' },
])
const textDirectionOptions = computed(() => [
  { label: t('library.dirAuto'), value: 'auto' },
  { label: t('library.dirLtr'), value: 'ltr' },
  { label: t('library.dirVertical'), value: 'v_rtl' },
  { label: t('library.dirRtl'), value: 'rtl' },
])
const textDirectionModel = computed({
  get: () => editingBook.value.textDirection || 'auto',
  set: (val) => { editingBook.value.textDirection = val === 'auto' ? null : String(val) },
})
const isReadOnly = computed(() => isBookPublished(editingBook.value) || (!!props.book && isBookPublished(props.book)))
const invalidTitle = computed(() => editingBook.value.title !== props.book?.title && !UpdateBookSchema.shape.title.safeParse(editingBook.value.title).success)

/**
 * Отправка заявки идёт сразу по клику в блоке публикации, отдельным PATCH'ем
 * только с publicStatus: держать её «в форме» до «Сохранить» нельзя — кнопка
 * обещает отправку, а закрытие модалки молча теряло заявку.
 */
async function updatePublishStatus(next: PublishStatus) {
  const bookId = editingBook.value.id
  const previous = editingBook.value.publicStatus ?? 'private'

  if (props.saving || isPublishLoading.value || bookId === undefined || bookId === null || next === previous)
    return

  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  const draft = editingBook.value
  draft.publicStatus = next
  isPublishLoading.value = true

  try {
    await store.updateBookInfo(bookId, { publicStatus: next })
  }
  catch {
    draft.publicStatus = previous
    void store.fetchBooks()
  }
  finally {
    isPublishLoading.value = false
  }
}

function onPublishRequest() {
  void updatePublishStatus('pending')
}

function onPublishCancel() {
  void updatePublishStatus('private')
}
</script>

<template>
  <KitDialog
    :visible="visible"
    :title="t('library.editBook')"
    icon="mdi:file-document-edit-outline"
    :max-width="640"
    @update:visible="value => { if (!saving) visible = value }"
  >
    <div class="edit-book-form" :inert="saving" :aria-busy="saving">
      <div v-if="!isReadOnly && editingBook.id" class="ai-tools">
        <template v-if="changes.length">
          <small role="status">{{ t('library.aiSuggestion') }} · {{ Object.keys(patch).length }} / {{ changes.length }}</small>
          <KitBtn
            size="sm"
            variant="tonal"
            :disabled="!Object.keys(patch).length"
            @click="apply"
          >
            {{ t('library.applyMetadata') }}
          </KitBtn>
          <KitBtn size="sm" variant="text" @click="clear">
            {{ t('library.cancelMetadata') }}
          </KitBtn>
        </template>
        <template v-else>
          <KitBtn
            size="sm"
            variant="tonal"
            :loading="pending"
            :disabled="networkStore.effectiveOffline"
            @click="suggest"
          >
            {{ t('library.fillMetadata') }}
          </KitBtn>
          <small role="status">{{ t(networkStore.effectiveOffline ? 'network.needOnline' : message || 'library.metadataHint') }}</small>
        </template>
      </div>
      <div class="book-identity">
        <button
          type="button"
          class="edit-cover-button"
          :aria-label="t('bookInfo.changeCover')"
          :disabled="isReadOnly"
          @click="editCoverInput?.click()"
        >
          <KitImage
            :src="editingBook.localCoverUrl || editingBook.coverUrl"
            :alt="editingBook.title || t('library.cover')"
            fallback-icon="mdi:image-plus"
          />
          <span class="cover-action">
            <Icon icon="mdi:camera-outline" />
            {{ t('bookInfo.changeCover') }}
          </span>
        </button>
        <input
          v-if="!isReadOnly"
          ref="editCoverInput"
          type="file"
          accept="image/*"
          hidden
          @change="onEditCoverChange"
        >

        <div class="identity-fields">
          <div class="form-field">
            <label for="edit-book-title">{{ t('library.bookTitle') }}</label>
            <KitInput
              id="edit-book-title"
              v-model="editingBook.title"
              :placeholder="t('library.bookTitle')"
              :disabled="isReadOnly"
              :aria-invalid="invalidTitle"
            />
            <small v-if="invalidTitle" role="alert">{{ t('library.invalidTitle') }}</small>
            <MetadataSuggestion
              v-if="changes.includes('title')"
              v-model="selected.title"
              :label="t('library.bookTitle')"
              :value="options.title"
            />
          </div>

          <div class="form-field">
            <label for="edit-book-author">{{ t('library.author') }}</label>
            <KitInput
              id="edit-book-author"
              v-model="editingBook.author"
              :placeholder="t('library.authorName')"
              :disabled="isReadOnly"
            />
            <MetadataSuggestion
              v-if="changes.includes('author')"
              v-model="selected.author"
              :label="t('library.author')"
              :value="options.author"
            />
          </div>
        </div>
      </div>

      <div class="metadata-grid">
        <div class="form-field" :inert="isReadOnly">
          <label>{{ t('library.bookLanguage') }}</label>
          <KitSelect v-if="editingBook.language !== undefined" v-model="editingBook.language" :options="bookLanguageOptions" />
          <MetadataSuggestion
            v-if="changes.includes('language')"
            v-model="selected.language"
            :label="t('library.bookLanguage')"
            :value="bookLanguageOptions.find(option => option.value === options.language)?.label"
          />
        </div>
        <div class="form-field">
          <label>{{ t('dictionary.status') }}</label>
          <KitSelect v-if="editingBook.status !== undefined" v-model="editingBook.status" :options="statusOptions" />
        </div>

        <div v-if="editingBook.type === 'manga'" class="form-field metadata-field--full" :inert="isReadOnly">
          <label>{{ t('library.textDirection') }}</label>
          <KitSelect
            v-if="editingBook.textDirection !== undefined"
            v-model="textDirectionModel"
            :options="textDirectionOptions"
            wrap-labels
          />
          <MetadataSuggestion
            v-if="changes.includes('textDirection')"
            v-model="selected.textDirection"
            :label="t('library.textDirection')"
            :value="textDirectionOptions.find(option => option.value === options.textDirection)?.label"
          />
        </div>

        <div class="form-field metadata-field--full">
          <label for="edit-book-collection">{{ t('library.collection') }}</label>
          <KitInput
            id="edit-book-collection"
            v-model="editingBook.collection"
            :placeholder="t('library.collectionPlaceholder')"
          />
          <MetadataSuggestion
            v-if="changes.includes('collection')"
            v-model="selected.collection"
            :label="t('library.collection')"
            :value="options.collection"
          />
        </div>

        <div class="form-field">
          <label for="edit-book-series">{{ t('library.series') }}</label>
          <KitInput
            id="edit-book-series"
            v-model="editingBook.series"
            :placeholder="t('library.seriesPlaceholder')"
            :disabled="isReadOnly"
          />
          <MetadataSuggestion
            v-if="changes.includes('series')"
            v-model="selected.series"
            :label="t('library.series')"
            :value="options.series"
          />
        </div>
        <div class="form-field">
          <label for="edit-book-volume">{{ t('library.volumeNumber') }}</label>
          <KitInput
            id="edit-book-volume"
            v-model="editingBook.seriesNumber"
            type="number"
            placeholder="1"
            :disabled="isReadOnly"
          />
          <MetadataSuggestion
            v-if="changes.includes('seriesNumber')"
            v-model="selected.seriesNumber"
            :label="t('library.volumeNumber')"
            :value="editingBook.type === 'manga' ? t('library.confirmVolume', { number: options.seriesNumber }) : options.seriesNumber"
          />
        </div>
      </div>

      <small v-if="duplicate" role="alert">{{ t('library.volumeExists', { title: duplicate.title }) }}</small>
      <div class="book-options-row">
        <KitCheckbox
          v-model="editingBook.isFavorite"
          :label="t('library.addToFavorites')"
        />

        <div class="form-field date-field">
          <label for="edit-book-created-at">{{ t('library.dateAdded') }}</label>
          <input
            id="edit-book-created-at"
            v-model="editingBook.createdAt"
            type="datetime-local"
            class="native-date-input"
            :disabled="isReadOnly"
          >
        </div>
      </div>

      <PublishRequestBlock
        v-if="!authStore.isSingleMode"
        :status="editingBook.publicStatus"
        :is-read-only="isReadOnly"
        :loading="isPublishLoading"
        @request="onPublishRequest"
        @cancel="onPublishCancel"
      />
    </div>
    <template #footer>
      <KitBtn
        variant="text"
        class="mr-auto"
        color="error"
        :disabled="saving || isPublishLoading || isReadOnly"
        @click="handleDelete"
      >
        {{ t('dictionary.deleteItem') }}
      </KitBtn>
      <div class="spacer" />
      <KitBtn variant="tonal" :disabled="saving" @click="visible = false">
        {{ t('dictionary.cancel') }}
      </KitBtn>
      <KitBtn
        color="primary"
        :loading="saving"
        :disabled="isPublishLoading || invalidTitle"
        @click="handleSave"
      >
        {{ t('dictionary.save') }}
      </KitBtn>
    </template>
  </KitDialog>
</template>

<style lang="scss" scoped>
.ai-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-primary-color);

  small {
    flex: 1 1 170px;
    color: var(--fg-secondary-color);
    line-height: 1.4;
  }
}
.edit-book-form {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 2px 2px 4px;
}

.book-identity {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  align-items: center;
  gap: 18px;
}

.identity-fields {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.edit-cover-button {
  position: relative;
  display: block;
  width: 88px;
  height: 132px;
  padding: 0;
  overflow: hidden;
  cursor: pointer;
  border: 1px solid var(--border-primary-color);
  border-radius: 10px;
  background-color: var(--bg-tertiary-color);
  color: var(--fg-primary-color);
  transition:
    border-color 0.18s ease,
    transform 0.18s ease;

  :deep(.kit-image) {
    border-radius: inherit;
  }

  &:hover {
    border-color: var(--fg-accent-color);
    transform: translateY(-1px);
  }

  &:focus-visible {
    outline: 2px solid var(--fg-accent-color);
    outline-offset: 3px;
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.65;
  }
}

.cover-action {
  position: absolute;
  inset: auto 5px 5px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  padding: 5px 4px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.68);
  color: #fff;
  font-size: 0.65rem;
  font-weight: 600;
  line-height: 1.1;

  :deep(svg) {
    flex: 0 0 auto;
    font-size: 0.85rem;
  }
}

.metadata-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 12px;
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;

  label {
    font-size: 0.85rem;
    color: var(--fg-secondary-color);
    font-weight: 500;
  }
}

.metadata-field--full {
  grid-column: 1 / -1;
}

.book-options-row {
  display: grid;
  grid-template-columns: minmax(130px, 0.75fr) minmax(0, 1.25fr);
  align-items: end;
  gap: 12px;
  padding-top: 14px;
  border-top: 1px solid var(--border-secondary-color);

  :deep(.kit-checkbox) {
    box-sizing: border-box;
    min-height: 61px;
    margin: 0;
    padding: 8px 12px;
    border: 1px solid var(--border-primary-color);
    border-radius: 8px;
    background-color: var(--bg-secondary-color);
  }
}

.date-field {
  min-width: 0;
}

.native-date-input {
  appearance: none;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  font-family: inherit;
  background-color: var(--bg-primary-color);
  color: var(--fg-primary-color);
  border: 1px solid var(--border-primary-color);
  border-radius: 6px;
  outline: none;
  height: 38px;
  padding: 0 10px;
  font-size: 0.875rem;

  &:focus {
    border-color: var(--fg-accent-color);
  }

  &:disabled {
    opacity: 0.65;
    cursor: not-allowed;
  }
}

@include media-down(xs) {
  .book-identity {
    grid-template-columns: 76px minmax(0, 1fr);
    gap: 12px;
  }

  .edit-cover-button {
    width: 76px;
    height: 114px;
  }

  .identity-fields {
    gap: 10px;
  }

  .book-options-row {
    grid-template-columns: minmax(0, 0.75fr) minmax(0, 1.25fr);
    gap: 8px;
  }

  .cover-action {
    inset-inline: 3px;
    font-size: 0.58rem;
  }
}
.mr-auto {
  margin-right: auto;
}
.spacer {
  flex-grow: 1;
}
</style>
