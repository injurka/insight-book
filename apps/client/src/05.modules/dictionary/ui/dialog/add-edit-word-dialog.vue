<script setup lang="ts">
import type { WordFormData } from '../../model'
import type { DictionaryWordSave, SelectOption } from '~/01.shared/types/models'
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRepos } from '~/00.plugins/di'
import { useToast } from '~/01.shared/composables/use-toast'
import { useTts } from '~/01.shared/composables/use-tts'
import { DIFFICULTY_SYSTEMS } from '~/01.shared/constants/difficulties'
import { useAnalysisStore } from '~/01.shared/store/analysis/analysis.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitInput } from '~/02.kit/atoms/kit-input/ui'
import { KitSafeHtml } from '~/02.kit/atoms/kit-safe-html/ui'
import { KitSelect } from '~/02.kit/molecules/kit-select/ui'
import { KitToggle } from '~/02.kit/molecules/kit-toggle/ui'
import { KitTooltip } from '~/02.kit/molecules/kit-tooltip/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { KitPrompt } from '~/02.kit/organisms/kit-prompt/ui'
import { useLibraryStore } from '~/05.modules/library'
import { useReaderStore } from '~/05.modules/reader'
import { useDictionaryStore } from '../../store/dictionary.store'

const repos = useRepos()
const analysisStore = useAnalysisStore()
const settingsStore = useGlobalSettingsStore()
const dictStore = useDictionaryStore()
const readerStore = useReaderStore()
const libraryStore = useLibraryStore()
const { speak, isPlaying, isLoading } = useTts()
const toast = useToast()
const { t } = useI18n()
const tagInputId = useId()

const localWord = ref<WordFormData>({})
const tagDraft = ref('')
const isDeckPromptOpen = ref(false)
const isAutoFilling = ref(false)
const isSaving = ref(false)
const showCardFields = ref(false)
const previewTranslation = ref(true)
const previewGrammar = ref(true)
const previewVocabulary = ref(true)

const tags = computed(() => splitTags(localWord.value.tags ?? ''))
const isEditing = computed(() => !!localWord.value.id)
const isEncounterMode = computed(() => isEditing.value && !!localWord.value.contextSentence && !showCardFields.value)
const hasNewEncounter = computed(() => {
  const { contextSentence, contextBookId, encounters } = localWord.value

  return !!contextSentence && !encounters?.some(encounter => encounter.sentence === contextSentence && encounter.bookId === (contextBookId || null))
})
const currentBookTitle = computed(() => {
  if (localWord.value.contextBookId) {
    const encBook = localWord.value.encounters?.find(e => e.bookId === localWord.value.contextBookId)?.book?.title

    if (encBook)
      return encBook
  }

  return readerStore.currentBook?.title || libraryStore.currentBookInfo?.title || null
})
const currentBookDeck = computed(() => {
  if (!currentBookTitle.value || !currentBookTitle.value.trim())
    return null

  const title = currentBookTitle.value.trim().toLowerCase()
  const lang = localWord.value.language || 'en'

  return dictStore.decks.find(deck => deck.language === lang && deck.name.trim().toLowerCase() === title) || null
})
const canCreateBookDeck = computed(() => !!currentBookTitle.value?.trim() && !currentBookDeck.value)
const deckIdsModel = computed<(string | number)[]>({
  get: () => {
    if (!localWord.value.deckIds || localWord.value.deckIds.length === 0)
      return ['none']

    return localWord.value.deckIds
  },
  set: (val) => {
    const lastSelected = val[val.length - 1]

    if (lastSelected === 'none') {
      localWord.value.deckIds = []

      return
    }

    const numericDecks = val.filter(v => v !== 'none').map(Number)
    localWord.value.deckIds = numericDecks
  },
})
const deckOptions = computed(() => {
  if (!localWord.value.language)
    return [{ label: t('dictionary.noDeckGeneral'), value: 'none' }]

  const opts: SelectOption[] = [{ label: t('dictionary.noDeckGeneral'), value: 'none' }]
  const langDecks = dictStore.decks.filter(deckItem => deckItem.language === localWord.value.language)
  langDecks.forEach(deckItem => opts.push({ label: deckItem.name, value: deckItem.id }))

  return opts
})
const currentDifficultyOptions = computed(() => {
  const lang = localWord.value.language || 'en'
  const system = DIFFICULTY_SYSTEMS[lang] || DIFFICULTY_SYSTEMS.default

  return [
    { label: t('dictionary.noDifficulty'), value: '' },
    ...system.map(opt => ({ label: opt.label, value: opt.value })),
  ]
})
const difficultyModel = computed({
  get: () => localWord.value.difficulty || '',
  set: (val) => { localWord.value.difficulty = val || null },
})

watch(() => analysisStore.addEditWordModalOpen, async (isOpen) => {
  if (isOpen) {
    await dictStore.fetchDecks()

    if (analysisStore.addEditWordModalOpen)
      selectBookDeck()
  }
  else {
    isDeckPromptOpen.value = false
    tagDraft.value = ''
  }
})
watch(() => analysisStore.wordToEdit, (newWord) => {
  tagDraft.value = ''
  showCardFields.value = false

  if (newWord)
    localWord.value = { ...newWord }

  else
    localWord.value = {}

  if (newWord && analysisStore.addEditWordModalOpen)
    selectBookDeck()
}, { deep: true })

function selectBookDeck() {
  const deck = currentBookDeck.value

  if (deck && !localWord.value.deckIds?.includes(deck.id))
    localWord.value.deckIds = [...(localWord.value.deckIds || []), deck.id]
}
function splitTags(value: string): string[] {
  return [...new Set(value.split(',').map(tag => tag.trim()).filter(Boolean))]
}
function addTags() {
  const draft = splitTags(tagDraft.value.replace(/[，、]/g, ','))

  if (draft.length)
    localWord.value.tags = [...new Set([...tags.value, ...draft])].join(', ')

  tagDraft.value = ''
}
function addTagsOnEnter(event: KeyboardEvent) {
  if (event.isComposing)
    return

  event.preventDefault()
  event.stopPropagation()
  addTags()
}
function removeTag(tag: string) {
  localWord.value.tags = tags.value.filter(value => value !== tag).join(', ')
}
async function saveWord(item: DictionaryWordSave) {
  if (isSaving.value)
    return

  isSaving.value = true

  try {
    await analysisStore.saveWordToDict(item)
  }
  catch (error) {
    if (!(error instanceof Error && 'status' in error))
      toast.error(t('dictionary.saveWordError'))
  }
  finally {
    isSaving.value = false
  }
}
function saveEncounter() {
  const { word, language, contextSentence, contextBookId } = localWord.value

  return saveWord({
    word,
    language,
    contextSentence,
    contextBookId,
    contextOnly: true,
  })
}
function handleSave() {
  addTags()

  return saveWord(localWord.value)
}
function handleDelete() {
  if (localWord.value.word && localWord.value.language)
    analysisStore.removeFromDict(localWord.value.word, localWord.value.language)
}
function playTTS() {
  if (localWord.value.word)
    speak(localWord.value.word, localWord.value.language)
}
function openCreateDeckPrompt() {
  isDeckPromptOpen.value = true
}
async function onInlineDeckSubmit(name: string) {
  if (name && name.trim()) {
    const lang = localWord.value.language || 'en'

    try {
      const newDeck = await dictStore.createDeck(name.trim(), lang)
      localWord.value.deckIds = [...(localWord.value.deckIds || []), newDeck.id]
    }
    catch {
      // Ошибка обрабатывается в сторе (показывается toast)
    }
  }
}
async function createDeckWithBookTitle() {
  if (currentBookTitle.value) {
    const title = currentBookTitle.value.trim()
    isDeckPromptOpen.value = false
    await onInlineDeckSubmit(title)
  }
}
async function autoFillWithAI() {
  if (!localWord.value.word)
    return

  isAutoFilling.value = true
  const lang = localWord.value.language || 'en'

  try {
    const res = await repos.dictionary.autoFillWord(localWord.value.word, lang)
    const validEntries = Object.entries(res).filter(([_, v]) => v)
    Object.assign(localWord.value, Object.fromEntries(validEntries))

    toast.success(t('dictionary.fieldsAutoFilled'))
  }
  catch (e) {
    toast.error(e instanceof Error ? e.message : t('dictionary.aiAutoFillError'))
  }
  finally {
    isAutoFilling.value = false
  }
}
</script>

<template>
  <KitDialog
    v-model:visible="analysisStore.addEditWordModalOpen"
    :title="isEncounterMode ? t('dictionary.journalContext') : isEditing ? t('dictionary.editCard') : t('dictionary.addToDict')"
    :max-width="550"
    z-index="1500"
  >
    <div v-if="localWord" class="dialog-content">
      <div class="word-preview">
        <div class="word-header">
          <div class="header-spacer" />
          <h3 class="dict-word">
            {{ localWord.word }}
          </h3>
          <div class="tts-wrapper">
            <KitTooltip :text="t('analysis.voice')">
              <KitBtn
                :icon="isPlaying ? 'mdi:stop' : 'mdi:volume-high'"
                :loading="isLoading"
                variant="text"
                size="sm"
                color="accent"
                :class="{ 'pulse-animation': isPlaying }"
                @click="playTTS"
              />
            </KitTooltip>
          </div>
        </div>
        <p v-if="localWord.transcription " class="dict-transcription">
          {{ localWord.transcription }}
        </p>
      </div>

      <div v-if="localWord.contextSentence || (localWord.encounters && localWord.encounters.length)" class="encounters-box">
        <p v-if="isEncounterMode" class="encounter-status">
          {{ t(hasNewEncounter ? 'dictionary.existingCardEncounter' : 'dictionary.encounterAlreadySaved') }}
        </p>
        <h4 v-else>
          {{ t('dictionary.journalContext') }}
        </h4>
        <div v-if="hasNewEncounter" class="encounter-item new">
          <span class="badge">{{ t('dictionary.statusNew') }}</span> {{ localWord.contextSentence }}
        </div>
        <div v-for="enc in localWord.encounters" :key="enc.id" class="encounter-item">
          <span class="source">{{ enc.book?.title || t('dictWord.fromBook') }}:</span>
          {{ enc.sentence }}
        </div>
      </div>

      <div v-if="!isEncounterMode" class="form-fields">
        <div class="form-group">
          <label>{{ t('dictionary.deck') }}</label>
          <div class="deck-selector-row">
            <KitSelect
              v-model="deckIdsModel"
              :options="deckOptions"
              :placeholder="t('dictionary.selectDeck')"
              multiple
            />
            <KitBtn
              v-if="settingsStore.isMobileInterface"
              icon="mdi:plus"
              variant="outlined"
              color="secondary"
              :aria-label="t('dictionary.newDeckName')"
              @click="openCreateDeckPrompt"
            />
            <KitBtn
              v-else
              icon="mdi:plus"
              variant="outlined"
              color="secondary"
              :aria-label="t('dictionary.newDeckName')"
              @click="openCreateDeckPrompt"
            >
              {{ t('dictionary.new') }}
            </KitBtn>
          </div>
        </div>

        <div class="form-group">
          <label>{{ t('dictionary.difficulty') }}</label>
          <KitSelect v-model="difficultyModel" :options="currentDifficultyOptions" />
        </div>

        <div class="form-group">
          <label :for="tagInputId">{{ t('dictionary.tags') }}</label>
          <div v-if="tags.length" class="tag-list">
            <div v-for="tag in tags" :key="tag" class="tag-chip">
              <span>{{ tag }}</span>
              <KitBtn
                icon="mdi:close"
                size="xs"
                variant="text"
                :aria-label="t('dictionary.removeTag', { tag })"
                @click="removeTag(tag)"
              />
            </div>
          </div>
          <div class="tag-input-row">
            <KitInput
              :id="tagInputId"
              v-model="tagDraft"
              :placeholder="t('dictionary.addTag')"
              enterkeyhint="done"
              @keydown.enter="addTagsOnEnter"
            />
            <KitBtn
              icon="mdi:plus"
              variant="outlined"
              color="secondary"
              :aria-label="t('dictionary.addTag')"
              :disabled="!tagDraft.trim()"
              @click="addTags"
            />
          </div>
        </div>

        <div class="form-group">
          <div class="form-group-header">
            <label>{{ t('dictionary.translation') }}</label>
            <KitToggle
              v-model="previewTranslation"
              :options="[
                { value: false, icon: 'mdi:pencil', tooltip: t('dictionary.edit') || 'Редактировать' },
                { value: true, icon: 'mdi:eye', tooltip: t('dictionary.preview') || 'Предпросмотр' },
              ]"
              size="sm"
            />
          </div>
          <div v-if="previewTranslation" class="preview-box translation-preview">
            <KitSafeHtml v-if="localWord.translation" class="markdown-preview translation-content" :html="localWord.translation" />
          </div>
          <textarea
            v-else
            v-model="localWord.translation"
            class="custom-textarea"
            rows="4"
          />
        </div>

        <div class="form-group">
          <div class="form-group-header">
            <label>{{ t('dictionary.grammar') }}</label>
            <KitToggle
              v-model="previewGrammar"
              :options="[
                { value: false, icon: 'mdi:pencil', tooltip: t('dictionary.edit') || 'Редактировать' },
                { value: true, icon: 'mdi:eye', tooltip: t('dictionary.preview') || 'Предпросмотр' },
              ]"
              size="sm"
            />
          </div>
          <KitSafeHtml v-if="previewGrammar" class="markdown-preview preview-box" :html="localWord.grammarNote || ''" />
          <textarea
            v-else
            v-model="localWord.grammarNote"
            class="custom-textarea"
            rows="2"
            :placeholder="t('dictionary.grammarRulesExtra')"
          />
        </div>

        <div class="form-group">
          <div class="form-group-header">
            <label>{{ t('dictionary.vocabulary') }}</label>
            <KitToggle
              v-model="previewVocabulary"
              :options="[
                { value: false, icon: 'mdi:pencil', tooltip: t('dictionary.edit') || 'Редактировать' },
                { value: true, icon: 'mdi:eye', tooltip: t('dictionary.preview') || 'Предпросмотр' },
              ]"
              size="sm"
            />
          </div>
          <KitSafeHtml v-if="previewVocabulary" class="markdown-preview preview-box" :html="localWord.vocabularyNote || ''" />
          <textarea
            v-else
            v-model="localWord.vocabularyNote"
            class="custom-textarea"
            rows="2"
            :placeholder="t('dictionary.relatedVocab')"
          />
        </div>

        <div class="form-group">
          <label>{{ t('dictionary.notesMnemonic') }}</label>
          <textarea v-model="localWord.notes" class="custom-textarea" rows="2" />
        </div>
      </div>
    </div>
    <template #footer>
      <div v-if="isEncounterMode" class="footer-actions">
        <KitBtn variant="tonal" :disabled="isSaving" @click="showCardFields = true">
          {{ t('dictionary.editCard') }}
        </KitBtn>
        <div class="spacer" />
        <KitBtn
          v-if="hasNewEncounter"
          color="primary"
          :loading="isSaving"
          @click="saveEncounter"
        >
          {{ t('dictionary.addEncounter') }}
        </KitBtn>
      </div>
      <div v-else class="footer-actions">
        <KitTooltip :text="t('dictionary.autoFillAi')" placement="top">
          <KitBtn
            variant="tonal"
            color="accent"
            prepend-icon="mdi:robot-outline"
            :loading="isAutoFilling"
            @click="autoFillWithAI"
          >
            <span class="hide-mobile">{{ t('dictionary.autoFill') }}</span>
          </KitBtn>
        </KitTooltip>

        <KitTooltip v-if="isEditing" :text="t('dictionary.deleteItem')" placement="top">
          <KitBtn
            variant="outlined"
            color="secondary"
            icon="mdi:delete-outline"
            :aria-label="t('dictionary.deleteItem')"
            @click="handleDelete"
          />
        </KitTooltip>
        <div class="spacer" />
        <KitBtn variant="tonal" @click="analysisStore.addEditWordModalOpen = false">
          {{ t('dictionary.cancel') }}
        </KitBtn>
        <KitBtn color="primary" :loading="isSaving" @click="handleSave">
          {{ isEditing ? t('dictionary.save') : t('library.addBook') }}
        </KitBtn>
      </div>
    </template>
  </KitDialog>

  <KitPrompt
    v-model:visible="isDeckPromptOpen"
    :title="t('dictionary.newDeckName')"
    :placeholder="t('dictionary.newDeckName')"
    :confirm-text="t('dictionary.create')"
    z-index="1600"
    @submit="onInlineDeckSubmit"
  >
    <div v-if="canCreateBookDeck && currentBookTitle" class="deck-prompt-suggestion">
      <KitBtn
        size="sm"
        variant="tonal"
        color="secondary"
        icon="mdi:book-plus-outline"
        class="book-deck-btn"
        @click="createDeckWithBookTitle"
      >
        <span class="book-deck-btn-text">
          {{ t('dictionary.createBookDeck', { title: currentBookTitle }) }}
        </span>
      </KitBtn>
    </div>
  </KitPrompt>
</template>

<style lang="scss" scoped>
.dialog-content {
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.word-preview {
  padding: 12px;
  background-color: var(--bg-secondary-color);
  border-radius: 8px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.word-header {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  width: 100%;
  gap: 8px;
}
.header-spacer {
  grid-column: 1;
}
.dict-word {
  grid-column: 2;
  font-size: 1.8rem;
  font-weight: 600;
  margin: 0;
  color: var(--fg-accent-color);
  text-align: center;
}
.tts-wrapper {
  grid-column: 3;
  justify-self: start;
}
.dict-transcription {
  margin: 4px 0 0 0;
  font-size: 1.1rem;
  color: var(--fg-secondary-color);
}
.encounters-box {
  background: var(--bg-secondary-color);
  padding: 12px;
  border-radius: 8px;
  max-height: 150px;
  overflow-y: auto;
}
.encounters-box h4 {
  margin: 0 0 10px;
  font-size: 0.85rem;
  color: var(--fg-secondary-color);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.encounter-status {
  margin: 0 0 12px;
  font-size: 0.875rem;
  color: var(--fg-secondary-color);
}
.encounter-item {
  font-size: 0.9rem;
  font-style: italic;
  margin-bottom: 8px;
  padding-left: 10px;
  border-left: 3px solid var(--border-primary-color);
}
.encounter-item.new {
  border-left-color: var(--fg-accent-color);
  color: var(--fg-primary-color);
  font-weight: 500;
}
.encounter-item .badge {
  background: var(--fg-accent-color);
  color: white;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 0.7rem;
  font-style: normal;
  margin-right: 6px;
}
.encounter-item .source {
  font-weight: bold;
  font-style: normal;
  color: var(--fg-secondary-color);
  font-size: 0.8rem;
  margin-right: 6px;
}
.form-fields {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.form-group label {
  font-size: 0.9rem;
  font-weight: 500;
  color: var(--fg-secondary-color);
  margin: 0;
}
.form-group-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 2px;
}
.preview-box {
  width: 100%;
  background-color: var(--bg-secondary-color);
  color: var(--fg-primary-color);
  border-radius: 6px;
  padding: 10px 12px;
  font-size: 0.95rem;
  box-sizing: border-box;
  min-height: 44px;
  max-height: 300px;
  overflow-y: auto;
  line-height: 1.5;
}
.preview-box:empty::after {
  content: 'Нет данных для предпросмотра...';
  color: var(--fg-tertiary-color);
  font-style: italic;
}
.deck-selector-row {
  display: flex;
  gap: 8px;
  .kit-select-wrapper {
    flex-grow: 1;
  }
}
.translation-preview {
  display: flex;
  flex-direction: column;
}
.translation-content {
  margin-block: auto;
  overflow-wrap: anywhere;

  :deep(> :first-child) {
    margin-block-start: 0;
  }

  :deep(> :last-child) {
    margin-block-end: 0;
  }
}
.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding-inline-start: 10px;
  border-radius: 12px;
  background: var(--bg-secondary-color);
  font-size: 0.85rem;
  overflow-wrap: anywhere;
}
.tag-input-row {
  display: flex;
  gap: 8px;

  .kit-input-wrapper {
    flex: 1;
    min-width: 0;
  }
}
.custom-textarea {
  width: 100%;
  background-color: var(--bg-primary-color);
  color: var(--fg-primary-color);
  border: 1px solid var(--border-primary-color);
  border-radius: 6px;
  padding: 10px 12px;
  font-family: inherit;
  font-size: 0.95rem;
  resize: vertical;
  outline: none;
  transition: border-color 0.2s;
  &:focus {
    border-color: var(--fg-accent-color);
  }
}
.footer-actions {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 8px;
  .spacer {
    flex-grow: 1;
  }
}
.hide-mobile {
  @include media-down(sm) {
    display: none;
  }
}
.pulse-animation {
  animation: pulse 1.2s infinite;
}
@keyframes pulse {
  0% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.1);
    opacity: 0.8;
  }
  100% {
    transform: scale(1);
  }
}

.deck-prompt-suggestion {
  display: flex;
  width: 100%;

  .book-deck-btn {
    width: 100%;
    justify-content: flex-start;
    text-align: left;
    overflow: hidden;

    .book-deck-btn-text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
}
</style>
