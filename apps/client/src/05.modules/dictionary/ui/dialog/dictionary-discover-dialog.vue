<script setup lang="ts">
import type { CsvField } from '../../lib/csv-import'
import type { CatalogDeck, CatalogWord, SelectOption } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRepos } from '~/00.plugins/di'
import { useToast } from '~/01.shared/composables/use-toast'
import { formatDifficultyLabel } from '~/01.shared/constants/difficulties'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitCheckbox } from '~/02.kit/atoms/kit-checkbox/ui'
import { KitInput } from '~/02.kit/atoms/kit-input/ui'
import { KitSafeHtml } from '~/02.kit/atoms/kit-safe-html/ui'
import { KitScrollArea } from '~/02.kit/atoms/kit-scroll-area/ui'
import { KitSelect } from '~/02.kit/molecules/kit-select/ui'
import { KitViewSwitcher } from '~/02.kit/molecules/kit-view-switcher/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { useDictFilterOptions } from '../../composables/use-dict-filter-options'
import { csvRequest, fields, parseCsv } from '../../lib/csv-import'
import { useDictionaryStore } from '../../store/dictionary.store'

const visible = defineModel<boolean>('visible', { required: true })

const repos = useRepos()
const store = useDictionaryStore()
const toast = useToast()
const { t } = useI18n()
// -- Import Block --
const fileInputRef = useTemplateRef<HTMLInputElement>('fileInputRef')
const contentRef = useTemplateRef<HTMLElement>('contentRef')
const settings = useGlobalSettingsStore()
const { newDeckLangOptions } = useDictFilterOptions()

const activeTab = ref<'import' | 'catalog'>('catalog')
const selectedFile = ref<File | null>(null)
const sourceLanguage = ref(settings.appLanguage === 'en' ? 'zh' : 'en')
const csvRows = ref<string[][]>([])
const skipHeader = ref(false)
const columns = ref<CsvField[]>([])
const importDeckId = ref('none')
const importNewDeckName = ref('')
const importAutoFill = ref(false)
const isImporting = ref(false)
const cloningDeckId = ref<number | null>(null)
// -- Catalog Block --
const catalogDecks = ref<CatalogDeck[]>([])
const isCatalogLoading = ref(false)
const previewDeck = ref<CatalogDeck | null>(null)
const previewWords = ref<CatalogWord[]>([])
const isPreviewLoading = ref(false)

const sourceOptions = computed(() => newDeckLangOptions.value.filter(option => option.value !== settings.appLanguage))
const importRows = computed(() => csvRows.value.slice(skipHeader.value ? 1 : 0))
const previewRows = computed(() => importRows.value.slice(0, 3))
const tabItems = computed(() => [
  { id: 'catalog', label: t('dictionary.discover.marketplace_tab') },
  { id: 'import', label: t('dictionary.discover.import_tab') },
])
const isCloning = computed(() => cloningDeckId.value !== null)
const isBusy = computed(() => isCloning.value || isImporting.value)
const deckOptions = computed(() => {
  const opts: SelectOption[] = [{ label: t('dictionary.discover.no_deck'), value: 'none' }]
  store.decks.filter(d => d.language === sourceLanguage.value).forEach((d) => {
    opts.push({ label: d.name, value: d.id })
  })

  return opts
})

watch(sourceLanguage, () => {
  importDeckId.value = 'none'
})
watch([activeTab, previewDeck], () => {
  contentRef.value?.parentElement?.scrollTo({ top: 0 })
}, { flush: 'post' })

function setColumn(index: number, event: Event) {
  const field = (event.target as HTMLSelectElement).value as CsvField
  const previous = columns.value.indexOf(field)

  if (field && previous >= 0)
    columns.value[previous] = columns.value[index]

  columns.value[index] = field
}
function triggerFileUpload() {
  if (isBusy.value)
    return

  fileInputRef.value?.click()
}
async function onFileSelected(e: Event) {
  const target = e.target as HTMLInputElement

  const file = target.files?.[0]

  if (!file)
    return

  target.value = ''

  try {
    const rows = parseCsv(await file.text())
    csvRows.value = rows
    skipHeader.value = rows[0].some(cell => /^(?:word|слово|单词)$/i.test(cell))
    const count = rows.reduce((max, row) => Math.max(max, row.length), 0)
    columns.value = Array.from({ length: count }, (_, i) => fields[i] ?? '')
    selectedFile.value = file
  }
  catch (err) {
    toast.error(t('dictionary.discover.import_failed', { error: (err as Error).message }))
  }
}
async function doImport() {
  if (!selectedFile.value || isBusy.value)
    return

  isImporting.value = true

  try {
    const newDeckName = importNewDeckName.value.trim() || undefined
    const request = csvRequest(importRows.value, columns.value, {
      language: sourceLanguage.value,
      deckId: newDeckName || importDeckId.value === 'none' ? undefined : Number(importDeckId.value),
      newDeckName,
      autoFill: importAutoFill.value,
    })
    await repos.dictionary.importCsv(request)
    selectedFile.value = null
    csvRows.value = []

    await store.fetchDictionary()
    await store.fetchDecks()
    visible.value = false
    toast.success(t('dictionary.discover.import_success'))
  }
  catch (err: unknown) {
    toast.error(t('dictionary.discover.import_failed', { error: (err as Error).message }))
  }
  finally {
    isImporting.value = false
  }
}
async function loadCatalog() {
  isCatalogLoading.value = true

  try {
    const res = await repos.dictionary.catalog()
    catalogDecks.value = Array.isArray(res) ? res : (res as unknown as { data: CatalogDeck[] }).data || []
  }
  catch (err: unknown) {
    console.error(err)
  }
  finally {
    isCatalogLoading.value = false
  }
}
async function openPreview(deck: CatalogDeck) {
  if (isBusy.value)
    return

  previewDeck.value = deck
  previewWords.value = []
  isPreviewLoading.value = true

  try {
    previewWords.value = await repos.dictionary.catalogWords(deck.id)
  }
  catch (err: unknown) {
    toast.error(t('dictionary.discover.preview_failed', { error: (err as Error).message }))
  }
  finally {
    isPreviewLoading.value = false
  }
}
function closePreview() {
  if (isBusy.value)
    return

  previewDeck.value = null
}
async function cloneDeck(id: number) {
  if (isBusy.value)
    return

  cloningDeckId.value = id

  try {
    await repos.dictionary.cloneCatalog(id)
    await store.fetchDictionary()
    await store.fetchDecks()

    previewDeck.value = null
    visible.value = false
    toast.success(t('dictionary.discover.clone_success'))
  }
  catch (err: unknown) {
    toast.error(t('dictionary.discover.clone_failed', { error: (err as Error).message }))
  }
  finally {
    cloningDeckId.value = null
  }
}

onMounted(() => {
  loadCatalog()
})
</script>

<template>
  <KitDialog
    v-model:visible="visible"
    :title="t('dictionary.discover.title')"
    icon="mdi:bookshelf"
    :max-width="800"
    :persistent="isBusy"
    :closable="!isBusy"
    :minimizable="false"
    rounded-body
  >
    <template #toolbar>
      <KitViewSwitcher
        v-model="activeTab"
        :items="tabItems"
        :disabled="isBusy"
        full-width
      />
    </template>

    <div ref="contentRef">
      <div v-if="activeTab === 'import'" role="tabpanel" :aria-label="t('dictionary.discover.import_tab')">
        <div
          v-if="!selectedFile"
          class="upload-area"
          :class="{ 'is-disabled': isBusy }"
          @click="triggerFileUpload"
        >
          <Icon icon="mdi:file-upload-outline" class="upload-icon" />
          <h3>{{ t('dictionary.discover.upload_title') }}</h3>
          <p>{{ t('dictionary.discover.upload_desc') }}</p>
          <input
            ref="fileInputRef"
            type="file"
            accept=".csv,.tsv,.txt"
            hidden
            :disabled="isBusy"
            @change="onFileSelected"
          >
        </div>

        <div v-else class="mapping-area">
          <div class="selected-file-info">
            <span><b>{{ t('dictionary.discover.file') }}</b> {{ selectedFile.name }}</span>
            <KitBtn
              size="xs"
              variant="text"
              color="error"
              :disabled="isBusy"
              @click="selectedFile = null; csvRows = []"
            >
              {{ t('dictionary.discover.change') }}
            </KitBtn>
          </div>

          <h4>{{ t('dictionary.discover.data_mapping') }}</h4>
          <p>{{ t('dictionary.discover.data_mapping_desc') }}</p>

          <KitCheckbox v-model="skipHeader" :label="t('dictionary.discover.header')" :disabled="isBusy" />
          <div class="preview-table">
            <table>
              <thead>
                <tr>
                  <th v-for="(field, i) in columns" :key="i">
                    <select
                      :aria-label="t('dictionary.discover.col_num', { num: i + 1 })"
                      :value="field"
                      :disabled="isBusy"
                      @change="setColumn(i, $event)"
                    >
                      <option value="">
                        —
                      </option>
                      <option v-for="name in fields" :key="name" :value="name">
                        {{ name === 'tags' ? t('dictionary.tags') : t(`dictionary.discover.col_${name}`) }}
                      </option>
                    </select>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, r) in previewRows" :key="r">
                  <td v-for="(cell, c) in row" :key="c">
                    {{ cell }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <h4>{{ t('dictionary.discover.source_language') }}</h4>
          <KitSelect v-model="sourceLanguage" :options="sourceOptions" :disabled="isBusy" />
          <h4>{{ t('dictionary.discover.target_deck') }}</h4>
          <div class="form-row">
            <KitSelect
              v-model="importDeckId"
              :options="deckOptions"
              :disabled="isBusy"
              class="form-field"
            />
            <span>{{ t('dictionary.discover.or') }}</span>
            <KitInput
              v-model="importNewDeckName"
              :placeholder="t('dictionary.discover.new_deck_placeholder')"
              :disabled="isBusy"
              class="form-field"
            />
          </div>

          <div class="checkbox-row">
            <KitCheckbox v-model="importAutoFill" :label="t('dictionary.discover.auto_fill_label')" :disabled="isBusy" />
          </div>

          <KitBtn
            color="primary"
            class="submit-btn"
            :disabled="isBusy || !importRows.length || !columns.includes('word') || sourceLanguage === settings.appLanguage"
            :loading="isImporting"
            @click="doImport"
          >
            {{ isImporting ? t('dictionary.discover.importing') : t('dictionary.discover.import_btn') }}
          </KitBtn>
        </div>
      </div>

      <div v-else role="tabpanel" :aria-label="t('dictionary.discover.marketplace_tab')">
        <Transition name="fade" mode="out-in">
          <div v-if="previewDeck" key="preview" class="preview-container">
            <div class="preview-header">
              <KitBtn
                icon="mdi:arrow-left"
                variant="text"
                :disabled="isBusy"
                @click="closePreview"
              />
              <h3>{{ previewDeck.name }}</h3>
              <div class="spacer" />
              <KitBtn
                color="primary"
                size="sm"
                icon="mdi:plus"
                :loading="cloningDeckId === previewDeck.id"
                :disabled="isBusy && cloningDeckId !== previewDeck.id"
                @click="cloneDeck(previewDeck.id)"
              >
                {{ t('dictionary.discover.add_to_library') }}
              </KitBtn>
            </div>
            <div v-if="isPreviewLoading" class="loading-container">
              <Icon icon="mdi:loading" class="spin-icon loading-icon" />
            </div>
            <KitScrollArea v-else class="preview-list-scroll" size="sm">
              <div class="preview-list">
                <div v-for="w in previewWords" :key="w.id" class="preview-word-item">
                  <div class="w-main">
                    <span class="w-text">{{ w.word }}</span>
                    <span v-if="w.transcription" class="w-tr">{{ w.transcription }}</span>
                  </div>
                  <KitSafeHtml class="w-trans" :html="w.translation" />
                </div>
              </div>
            </KitScrollArea>
          </div>

          <div v-else key="catalog">
            <div v-if="isCatalogLoading" class="loading-container">
              <Icon icon="mdi:loading" class="spin-icon loading-icon" />
            </div>
            <div v-else-if="catalogDecks.length === 0" class="empty-catalog">
              {{ t('dictionary.discover.no_decks') }}
            </div>
            <div v-else class="catalog-grid" :class="{ 'is-disabled': isBusy }">
              <div
                v-for="deck in catalogDecks"
                :key="deck.id"
                class="catalog-card"
                :class="{
                  'is-cloning': cloningDeckId === deck.id,
                  'is-disabled': isBusy && cloningDeckId !== deck.id,
                }"
                @click="openPreview(deck)"
              >
                <div class="card-header">
                  <h4>{{ deck.name }}</h4>
                  <span class="deck-lang">{{ deck.language }}</span>
                </div>
                <p class="deck-desc">
                  {{ deck.description }}
                </p>
                <div class="card-footer">
                  <div class="footer-stats">
                    <span>{{ deck.difficulty ? formatDifficultyLabel(deck.difficulty, deck.language) : t('dictionary.discover.all_levels') }}</span>
                    <span>{{ t('dictionary.discover.words_count', { count: deck.wordCount }) }}</span>
                  </div>
                  <KitBtn
                    variant="tonal"
                    color="primary"
                    size="sm"
                    icon="mdi:plus"
                    class="card-btn"
                    :title="t('dictionary.discover.add_to_library')"
                    :loading="cloningDeckId === deck.id"
                    :disabled="isBusy && cloningDeckId !== deck.id"
                    @click.stop="cloneDeck(deck.id)"
                  />
                </div>
              </div>
            </div>
          </div>
        </Transition>
      </div>
    </div>
  </KitDialog>
</template>

<style scoped lang="scss">
.upload-area {
  text-align: center;
  padding: 48px;
  border: 2px dashed var(--border-secondary-color);
  border-radius: 16px;
  cursor: pointer;
  transition:
    background-color 0.2s ease,
    border-color 0.2s ease;
  background-color: var(--bg-secondary-color);

  &:hover {
    background-color: var(--bg-tertiary-color);
    border-color: var(--border-primary-color);
  }

  &.is-disabled {
    opacity: 0.6;
    cursor: not-allowed;
    pointer-events: none;
  }
}

.upload-icon {
  font-size: 56px;
  color: var(--fg-tertiary-color);
  margin-bottom: 16px;
  transition: color 0.2s ease;
}

.upload-area:hover .upload-icon {
  color: var(--fg-accent-color);
}

.selected-file-info {
  margin-bottom: 24px;
  padding: 16px;
  background: var(--bg-secondary-color);
  border-radius: 12px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  border: 1px solid var(--border-secondary-color);
}

.preview-table {
  overflow-x: auto;
  margin-bottom: 24px;
  border-radius: 12px;
  border: 1px solid var(--border-secondary-color);

  table {
    width: 100%;
    text-align: left;
    border-collapse: collapse;

    th {
      padding: 12px;
      background: var(--bg-secondary-color);
      border-bottom: 1px solid var(--border-secondary-color);

      select {
        width: 100%;
        padding: 6px;
        border-radius: 6px;
        border: 1px solid var(--border-secondary-color);
        background: var(--bg-primary-color);
        color: var(--fg-primary-color);
        outline: none;
      }

      span {
        color: var(--fg-secondary-color);
        font-weight: 600;
      }
    }

    tbody tr {
      border-bottom: 1px solid var(--border-secondary-color);

      &:last-child {
        border-bottom: none;
      }

      td {
        padding: 12px;
        font-size: 0.9rem;
        color: var(--fg-primary-color);
      }
    }
  }
}

.form-row {
  display: flex;
  gap: 16px;
  margin-bottom: 24px;

  .form-field {
    flex: 1;
  }

  span {
    align-self: center;
    color: var(--fg-secondary-color);
    font-weight: 500;
  }
}

.checkbox-row {
  margin-bottom: 24px;
}

.submit-btn {
  width: 100%;
  font-weight: 600;
  padding: 12px;
}

.loading-container,
.empty-catalog {
  text-align: center;
  padding: 60px 20px;
  color: var(--fg-secondary-color);
  font-size: 1.1rem;
}

.loading-icon {
  font-size: 40px;
  color: var(--fg-accent-color);
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.catalog-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 20px;
}

.catalog-card {
  background: var(--bg-secondary-color);
  border-radius: 16px;
  padding: 24px;
  border: 1px solid var(--border-secondary-color);
  display: flex;
  flex-direction: column;
  gap: 16px;
  cursor: pointer;
  transition:
    border-color 0.25s ease,
    opacity 0.25s ease;

  &:hover {
    border-color: var(--border-accent-color);
  }

  &.is-disabled {
    opacity: 0.5;
    cursor: not-allowed;
    pointer-events: none;
  }

  &.is-cloning {
    cursor: wait;
    border-color: var(--border-accent-color);
  }

  .card-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;

    h4 {
      margin: 0;
      font-size: 1.2rem;
      font-weight: 700;
      color: var(--fg-primary-color);
      line-height: 1.3;
    }

    .deck-lang {
      background: rgba(var(--fg-accent-color-rgb, 225, 96, 50), 0.15);
      color: var(--fg-accent-color);
      padding: 4px 8px;
      border-radius: 6px;
      font-size: 0.75rem;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
  }

  .deck-desc {
    margin: 0;
    font-size: 0.95rem;
    color: var(--fg-secondary-color);
    line-height: 1.5;
    flex: 1;
  }

  .card-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-top: 16px;
    border-top: 1px dashed var(--border-secondary-color);
    font-size: 0.85rem;
    font-weight: 500;
    color: var(--fg-tertiary-color);

    .footer-stats {
      display: flex;
      gap: 12px;
      align-items: center;

      span {
        display: inline-flex;
        align-items: center;

        &:not(:last-child)::after {
          content: '•';
          margin-left: 12px;
          color: var(--border-primary-color);
        }
      }
    }
  }

  .card-btn {
    flex-shrink: 0;
    margin: 0;
  }
}

.preview-container {
  display: flex;
  flex-direction: column;
  gap: 16px;
  height: 100%;
}

.preview-header {
  display: flex;
  align-items: center;
  gap: 12px;

  h3 {
    margin: 0;
    font-size: 1.2rem;
    color: var(--fg-primary-color);
  }

  .spacer {
    flex-grow: 1;
  }
}

.preview-list-scroll {
  flex: 1;
  min-height: 0;
  border-radius: 8px;
}

.preview-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-right: 4px;
}

.preview-word-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px;
  background: var(--bg-secondary-color);
  border: 1px solid var(--border-secondary-color);
  border-radius: 8px;

  .w-main {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;

    .w-text {
      font-weight: 600;
      color: var(--fg-accent-color);
      font-size: 1.1rem;
    }

    .w-tr {
      font-size: 0.9rem;
      color: var(--fg-secondary-color);
    }
  }

  .w-trans {
    font-size: 0.95rem;
    color: var(--fg-primary-color);
    line-height: 1.4;
  }
}

.fade-enter-active,
.fade-leave-active {
  transition:
    opacity 0.2s,
    transform 0.2s;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translateY(-5px);
}

@include media-down(sm) {
  .upload-area {
    padding: 24px 16px;
    border-radius: 12px;

    .upload-icon {
      font-size: 40px;
      margin-bottom: 10px;
    }

    h3 {
      font-size: 1.05rem;
    }

    p {
      font-size: 0.85rem;
    }
  }

  .catalog-grid {
    grid-template-columns: 1fr;
    gap: 12px;
  }

  .catalog-card {
    padding: 14px 16px;
    border-radius: 14px;
    gap: 10px;

    .card-header {
      h4 {
        font-size: 1.05rem;
      }
    }

    .deck-desc {
      font-size: 0.88rem;
      line-height: 1.4;
    }

    .card-footer {
      padding-top: 10px;
      font-size: 0.8rem;
    }
  }

  .preview-word-item {
    padding: 10px 12px;
  }
}
</style>
