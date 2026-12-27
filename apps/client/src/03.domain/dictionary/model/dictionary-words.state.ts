import type { UserDictItem } from '~/01.shared/types/models'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'

const useDictionaryListStore = defineStore('dictionary-list', () => {
  const words = shallowRef<UserDictItem[]>([])

  onScopeDispose(registerSessionCleanup(() => {
    words.value = []
  }))

  return { words }
})

export function useDictionaryWords() {
  return storeToRefs(useDictionaryListStore()).words
}
