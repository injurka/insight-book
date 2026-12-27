import type { Ref } from 'vue'
import type { Suggestions } from '../lib/metadata'
import type { Book } from '~/01.shared/types/models'
import { computed, ref, watch } from 'vue'
import { useRepos } from '~/03.domain/repositories'
import { existingVolume, matchMetadata } from '../lib/metadata'

type Field = keyof Suggestions

export function useMetadataSuggestions(draft: Ref<Partial<Book>>, books: () => Book[], visible: Ref<boolean>) {
  const repos = useRepos()
  const pending = ref(false)
  const message = ref('')
  const options = ref<Suggestions>({})
  const selected = ref<Partial<Record<Field, boolean>>>({})
  let revision = 0

  const changes = computed(() => (Object.keys(options.value) as Field[]).filter(key => options.value[key] !== draft.value[key]))
  const patch = computed(() => Object.fromEntries(changes.value.filter(key => selected.value[key]).map(key => [key, options.value[key]])))
  const duplicate = computed(() => existingVolume({ ...draft.value, ...patch.value }, books()))

  function clear() {
    revision++
    options.value = {}
    selected.value = {}
    pending.value = false
    message.value = ''
  }

  watch([visible, () => draft.value.id], clear)

  watch(() => ({ ...draft.value }), (current, previous) => {
    for (const key of Object.keys(options.value) as Field[]) {
      if (current[key] !== previous[key])
        selected.value[key] = false
    }
  })

  async function suggest() {
    const original = { ...draft.value }

    if (!original.id || pending.value)
      return

    clear()
    const request = revision
    pending.value = true

    try {
      const data = await repos.book.suggestMetadata(original.id)

      if (request !== revision)
        return

      options.value = matchMetadata(draft.value, data, books())
      selected.value = Object.fromEntries(changes.value.map(key => [key, original[key] === draft.value[key]]))

      // A compilation can reuse the cover of just one of its volumes.
      if (original.type === 'manga' && options.value.seriesNumber)
        selected.value.seriesNumber = false

      if (!changes.value.length)
        message.value = 'library.metadataEmpty'
    }
    catch {
      if (request === revision)
        message.value = 'library.metadataError'
    }
    finally {
      if (request === revision)
        pending.value = false
    }
  }

  function apply() {
    draft.value = { ...draft.value, ...patch.value }
    clear()
  }

  return {
    pending,
    message,
    options,
    selected,
    changes,
    patch,
    duplicate,
    suggest,
    apply,
    clear,
  }
}
