import type { UpdateBookDto } from '@injurka/insight-book-contracts'
import type { Ref } from 'vue'
import type { Book } from '~/01.shared/types/models'
import { ref, watch } from 'vue'
import { formatToDateTimeLocal, parseFromDateTimeLocal } from '../lib/formatters'

type MetadataPatch = Omit<UpdateBookDto, 'currentPage' | 'publicStatus'>

export interface BookEdit {
  id: number
  bookData: MetadataPatch
  coverFile: File | null
}

interface EditEvents {
  (event: 'save', data: BookEdit): void
  (event: 'delete', id: number): void
}

type Editable = NonNullable<MetadataPatch['expected']>

function changedFields(original: Partial<Book>, draft: Partial<Book>, source: Book): MetadataPatch {
  const patch: Editable = {}

  function copy<K extends keyof Editable>(key: K, value: Editable[K]) {
    if (value !== original[key])
      patch[key] = value
  }

  copy('title', draft.title)
  copy('author', draft.author)
  copy('language', draft.language)
  copy('series', draft.series)
  copy('seriesNumber', draft.seriesNumber)
  copy('collection', draft.collection)
  copy('isFavorite', draft.isFavorite)

  if (draft.status === 'reading' || draft.status === 'to-read' || draft.status === 'have-read')
    copy('status', draft.status)

  if (draft.createdAt && draft.createdAt !== original.createdAt)
    patch.createdAt = parseFromDateTimeLocal(draft.createdAt)

  if (draft.textDirection !== original.textDirection)
    patch.textDirection = draft.textDirection === 'auto' ? null : draft.textDirection

  const changed = Object.keys(patch) as (keyof Editable)[]

  if (!changed.length)
    return {}

  // Compare exact persisted values, including timestamp seconds hidden by datetime-local.
  const expected = Object.fromEntries(changed.map(key => [key, source[key] ?? null]))

  return { ...patch, expected }
}

export function useEditBookForm(bookProp: Ref<Book | null>, visible: Ref<boolean>, emit: EditEvents) {
  const editCoverInput = ref<HTMLInputElement | null>(null)
  const editingBook = ref<Partial<Book>>({})
  const editingCoverFile = ref<File | null>(null)
  let original: Partial<Book> = {}
  let source: Book | undefined

  watch([visible, () => bookProp.value?.id], ([open]) => {
    const book = bookProp.value

    if (!open || !book)
      return

    editingCoverFile.value = null
    original = {
      ...book,
      language: book.language === 'jp' ? 'ja' : book.language,
      createdAt: formatToDateTimeLocal(book.createdAt),
      status: book.status || 'reading',
      isFavorite: book.isFavorite ?? false,
      textDirection: book.textDirection || 'auto',
    }
    source = { ...book, status: original.status, isFavorite: original.isFavorite }
    editingBook.value = { ...original }
  }, { immediate: true })

  function onEditCoverChange(e: Event) {
    const target = e.target as HTMLInputElement
    const file = target.files?.[0]

    if (!file)
      return

    editingCoverFile.value = file
    const reader = new FileReader()
    reader.onload = (event) => {
      if (editingCoverFile.value === file && typeof event.target?.result === 'string')
        editingBook.value.coverUrl = event.target.result
    }

    reader.readAsDataURL(file)
  }

  function handleSave() {
    const draft = editingBook.value

    if (source && draft.id === source.id)
      emit('save', { id: draft.id, bookData: changedFields(original, draft, source), coverFile: editingCoverFile.value })
  }

  function handleDelete() {
    if (editingBook.value.id !== undefined)
      emit('delete', editingBook.value.id)
  }

  return {
    editCoverInput,
    editingBook,
    editingCoverFile,
    onEditCoverChange,
    handleSave,
    handleDelete,
  }
}
