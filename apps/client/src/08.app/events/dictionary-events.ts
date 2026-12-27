import { appEventBus } from '~/01.shared/events/app-event-bus'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { i18n } from '~/01.shared/locales/i18n'
import { useToastStore } from '~/01.shared/notifications/toast.store'
import { useDictionaryStore } from '~/03.domain/dictionary'
import { useRepos } from '~/03.domain/repositories'

export function setupDictionaryEvents(signal: AbortSignal) {
  const repos = useRepos()
  appEventBus.on('DICTIONARY:WORD_SAVED', (item) => {
    useDictionaryStore().fetchDictionary()
    useToastStore().success(item.contextOnly ? i18n.global.t('dictionary.encounterSaved') : `Слово "${item.word}" сохранено`)
  }, signal)

  appEventBus.on('DICTIONARY:REQUEST_REMOVE_WORD', async (item) => {
    const isCurrent = captureQueryScope()
    const dictStore = useDictionaryStore()
    const toast = useToastStore()
    await repos.dictionary.remove(item.word, item.language)

    if (!isCurrent() || signal.aborted)
      return

    await dictStore.fetchDictionary()

    if (!isCurrent() || signal.aborted)
      return

    toast.success(`Слово "${item.word}" удалено`)
    appEventBus.emit('DICTIONARY:WORD_REMOVED', item)
  }, signal)
}
