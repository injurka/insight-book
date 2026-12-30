import type { UpdateStatsDto } from '@injurka/insight-book-contracts'
import type { Ref } from 'vue'
import { bookDescriptions, DESCRIPTION_LANGS } from '@injurka/insight-book-contracts'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { useToast } from '~/01.shared/composables/use-toast'
import { DIFFICULTY_SYSTEMS } from '~/01.shared/constants/difficulties'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { i18n } from '~/01.shared/locales/i18n'
import { useBookStore } from '~/03.domain/book'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { useBookManagementStore } from '~/04.features/manage-book'

type DescLang = typeof DESCRIPTION_LANGS[number]

interface StatsDraft {
  difficulty: string
  tags: string[]
  descriptionByLang: Record<DescLang, string>
}

function changesSince(original: StatsDraft, draft: StatsDraft): UpdateStatsDto | undefined {
  const values: UpdateStatsDto = {}
  const expected: NonNullable<UpdateStatsDto['expected']> = {}

  if (draft.difficulty !== original.difficulty) {
    values.difficulty = draft.difficulty
    expected.difficulty = original.difficulty
  }

  if (JSON.stringify(draft.tags) !== JSON.stringify(original.tags)) {
    values.tags = [...draft.tags]
    expected.tags = original.tags
  }

  for (const lang of DESCRIPTION_LANGS) {
    if (draft.descriptionByLang[lang] !== original.descriptionByLang[lang]) {
      values.descriptionByLang ??= {}
      expected.descriptionByLang ??= {}
      values.descriptionByLang[lang] = draft.descriptionByLang[lang]
      expected.descriptionByLang[lang] = original.descriptionByLang[lang]
    }
  }

  return Object.keys(values).length ? { ...values, expected } : undefined
}

export function useBookStatsEdit(isEditingStats: Ref<boolean>) {
  const bookStore = useBookStore()
  const management = useBookManagementStore()
  const settingsStore = useGlobalSettingsStore()
  const toast = useToast()

  const interfaceDescriptionLang = computed<DescLang>(() => (DESCRIPTION_LANGS as readonly string[]).includes(settingsStore.appLanguage)
    ? settingsStore.appLanguage as DescLang
    : 'ru')

  const editDescLang = ref<DescLang>(interfaceDescriptionLang.value)

  const isSaving = ref(false)
  const initialForm = shallowRef<StatsDraft & { id: number }>()
  const editForm = reactive<StatsDraft>({
    difficulty: '',
    tags: [],
    descriptionByLang: { ru: '', en: '', zh: '' },
  })

  const currentDifficultyOptions = computed(() => {
    const lang = bookStore.currentBookInfo?.language || 'en'
    const system = DIFFICULTY_SYSTEMS[lang] || DIFFICULTY_SYSTEMS.default

    return [
      { label: i18n.global.t('dictionary.noDifficulty'), value: '' },
      ...system.map(opt => ({ label: opt.label, value: opt.value })),
    ]
  })

  const difficultyLevelClass = computed(() => {
    const diffValue = bookStore.currentBookInfo?.stats?.difficulty

    if (!diffValue)
      return ''

    const lang = bookStore.currentBookInfo?.language || 'en'
    const system = DIFFICULTY_SYSTEMS[lang] || DIFFICULTY_SYSTEMS.default
    const found = system.find(s => s.value === diffValue)

    if (!found)
      return ''

    if (found.level <= 2)
      return 'level-easy'

    if (found.level <= 4)
      return 'level-medium'

    return 'level-hard'
  })

  const currentDescription = computed(() => {
    const descriptions = bookDescriptions(bookStore.currentBookInfo?.stats?.description)

    return descriptions[interfaceDescriptionLang.value]
      || DESCRIPTION_LANGS.map(lang => descriptions[lang]).find(value => value.trim())
      || i18n.global.t('bookStats.noDescription')
  })

  watch(isEditingStats, (open) => {
    const book = bookStore.currentBookInfo

    if (!open || !book) {
      initialForm.value = undefined

      return
    }

    const { stats } = book
    editForm.difficulty = stats?.difficulty ?? ''
    editForm.tags = [...(stats?.tags ?? [])]
    editForm.descriptionByLang = bookDescriptions(stats?.description)
    editDescLang.value = interfaceDescriptionLang.value
    initialForm.value = {
      id: book.id,
      difficulty: editForm.difficulty,
      tags: [...editForm.tags],
      descriptionByLang: { ...editForm.descriptionByLang },
    }
  }, { immediate: true })

  const changes = computed(() => initialForm.value && changesSince(initialForm.value, editForm))
  const isDirty = computed(() => !!changes.value)

  function reportFailure(id: number, error: unknown) {
    if (error instanceof Error && 'status' in error && error.status === 409)
      void bookStore.fetchBookInfo(id)

    toast.error(error instanceof Error ? error.message : i18n.global.t('library.updateInfoError'))
  }

  async function saveStats() {
    const draft = initialForm.value
    const patch = changes.value

    if (!draft || !patch || bookStore.currentBookInfo?.id !== draft.id || isSaving.value)
      return

    const scope = captureQueryScope()
    const current = () => scope() && initialForm.value === draft && bookStore.currentBookInfo?.id === draft.id
    isSaving.value = true

    try {
      await management.updateBookStats(draft.id, patch)

      if (current()) {
        isEditingStats.value = false
        toast.success(i18n.global.t('library.infoUpdated'))
      }
    }
    catch (e) {
      if (current())
        reportFailure(draft.id, e)
    }
    finally {
      isSaving.value = false
    }
  }

  async function triggerAiAnalysis() {
    if (!bookStore.currentBookInfo)
      return

    try {
      await management.analyzeFullBook(bookStore.currentBookInfo.id)
      isEditingStats.value = false
      toast.success(i18n.global.t('library.aiAnalysisSuccess'))
    }
    catch (e) {
      toast.error(e instanceof Error ? e.message : i18n.global.t('library.aiAnalysisError'))
    }
  }

  async function triggerVocabularyAnalysis() {
    if (!bookStore.currentBookInfo)
      return

    try {
      await management.analyzeVocabulary(bookStore.currentBookInfo.id)
      isEditingStats.value = false
      toast.success(i18n.global.t('library.vocabProfileSuccess'))
    }
    catch (e) {
      toast.error(e instanceof Error ? e.message : i18n.global.t('library.vocabAnalysisError'))
    }
  }

  return {
    editForm,
    isSaving,
    isDirty,
    editDescLang,
    currentDescription,
    currentDifficultyOptions,
    difficultyLevelClass,
    saveStats,
    triggerAiAnalysis,
    triggerVocabularyAnalysis,
    DESCRIPTION_LANGS,
  }
}
