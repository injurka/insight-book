import { useRepos } from '~/00.plugins/di'
import { i18n } from '~/00.plugins/i18n'
import { appEventBus } from '~/01.shared/events/app-event-bus'
import { useToastStore } from '~/01.shared/store/toast.store'
import { useDictionaryStore } from '~/05.modules/dictionary'

const repos = useRepos()

export function setupDictionaryEvents() {
  appEventBus.on('DICTIONARY:WORD_SAVED', (item) => {
    useDictionaryStore().fetchDictionary()
    useToastStore().success(item.contextOnly ? i18n.global.t('dictionary.encounterSaved') : `Слово "${item.word}" сохранено`)
  })

  appEventBus.on('DICTIONARY:REQUEST_REMOVE_WORD', async (item) => {
    await repos.dictionary.remove(item.word, item.language)
    const dictStore = useDictionaryStore()
    await dictStore.fetchDictionary()
    useToastStore().success(`Слово "${item.word}" удалено`)
    appEventBus.emit('DICTIONARY:WORD_REMOVED', item)
  })
}
