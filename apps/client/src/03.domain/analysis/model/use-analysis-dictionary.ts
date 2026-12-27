import type { Ref } from 'vue'
import type { AnalysisContext } from './analysis-source'
import type { WordPopoverData } from './types'
import type { DictionaryWordSave, LlmAnalysis, UserDictItem } from '~/01.shared/types/models'
import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { ref } from 'vue'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { appEventBus } from '~/01.shared/events/app-event-bus'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { i18n } from '~/01.shared/locales/i18n'
import { useToastStore } from '~/01.shared/notifications/toast.store'
import { useRepos } from '~/03.domain/repositories'
import { useGlobalSettingsStore } from '~/03.domain/settings'

export function useAnalysisDictionary({ getCurrentBook }: AnalysisContext, wordPopover: Ref<WordPopoverData | null>) {
  const repos = useRepos()
  const { trackEvent } = useTracking()

  const addEditWordModalOpen = ref(false)
  const wordToEdit = ref<Partial<UserDictItem> & { contextSentence?: string, contextBookId?: number } | null>(null)

  function editDictionaryWord(word: UserDictItem) {
    wordToEdit.value = word
    addEditWordModalOpen.value = true
  }

  function closeDictionaryEditor() {
    addEditWordModalOpen.value = false
  }

  function escapeInlineText(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function buildAiNotes(aiData?: LlmAnalysis) {
    if (!aiData)
      return { grammarNote: null, vocabularyNote: null }

    const grammarNote = aiData.grammarRules?.length
      ? aiData.grammarRules.map(rule => `<b>${escapeInlineText(rule.pattern || '')}</b> — ${escapeInlineText(rule.explanation || '')}`).join('<br>')
      : null

    const vocabularyNote = aiData.vocabulary?.length
      ? aiData.vocabulary
          .filter(vocabItem => vocabItem && vocabItem.word)
          .map(vocabItem => `<b>${escapeInlineText(vocabItem.word)}</b> (${escapeInlineText(vocabItem.transcription || '')}) — ${escapeInlineText(vocabItem.meaning || '')}`)
          .join('<br>')
      : null

    return { grammarNote, vocabularyNote }
  }

  function buildInitialWordToEdit(wordData: WordPopoverData, bookLanguage: string, localMatch?: UserDictItem) {
    if (localMatch) {
      return {
        ...localMatch,
        contextSentence: wordData.contextSentence,
        contextBookId: wordData.contextBookId,
      }
    }

    const { grammarNote, vocabularyNote } = buildAiNotes(wordData.aiData)

    return {
      word: wordData.word,
      transcription: wordData.transcription,
      translation: wordData.translation,
      grammarNote,
      vocabularyNote,
      language: bookLanguage,
      contextSentence: wordData.contextSentence,
      contextBookId: wordData.contextBookId,
    }
  }

  async function findWordForEditing(word: string, language: string) {
    try {
      return await repos.dictionary.get(word, language)
    }
    catch (error) {
      if (!(error instanceof Error && 'status' in error && error.status === 404))
        throw error
    }
  }

  async function openAddEditWordModal(wordData: WordPopoverData) {
    const language = normalizeLanguageCode(wordData.source?.language || getCurrentBook()?.language) || 'en'
    const settings = useGlobalSettingsStore()
    const targetLanguage = settings.appLanguage
    let existingWord: UserDictItem | undefined

    try {
      existingWord = await findWordForEditing(wordData.word, language)
    }
    catch {
      if (wordPopover.value === wordData)
        useToastStore().error(i18n.global.t('dictionary.loadWordError'))

      return false
    }

    if (wordPopover.value !== wordData || settings.appLanguage !== targetLanguage)
      return false

    wordToEdit.value = buildInitialWordToEdit(wordData, language, existingWord)
    addEditWordModalOpen.value = true

    return true
  }

  async function saveWordToDict(item: DictionaryWordSave) {
    const settingsStore = useGlobalSettingsStore()

    if (item.language === settingsStore.appLanguage) {
      useToastStore().info(i18n.global.t('dictionary.cannotSaveSameLanguage'))

      return
    }

    const form = wordToEdit.value
    const isCurrent = captureQueryScope()
    const targetLanguage = settingsStore.appLanguage
    await repos.dictionary.upsert(item)

    if (!isCurrent() || settingsStore.appLanguage !== targetLanguage)
      return

    if (wordToEdit.value === form)
      addEditWordModalOpen.value = false

    if (!item.contextOnly)
      trackEvent('word_saved_to_dict', { language: item.language })

    appEventBus.emit('DICTIONARY:WORD_SAVED', item)
  }

  async function removeFromDict(word: string, language: string) {
    addEditWordModalOpen.value = false

    trackEvent('word_removed_from_dict', { word })

    appEventBus.emit('DICTIONARY:REQUEST_REMOVE_WORD', { word, language })

    if (wordPopover.value && wordPopover.value.word === word)
      wordPopover.value.isSaved = false
  }

  return {
    editDictionaryWord,
    closeDictionaryEditor,
    addEditWordModalOpen,
    wordToEdit,
    openAddEditWordModal,
    saveWordToDict,
    removeFromDict,
  }
}
