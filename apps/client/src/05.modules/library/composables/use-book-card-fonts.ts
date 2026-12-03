import type { Book } from '~/01.shared/types/models'
import { ref, watchEffect } from 'vue'
import { hasCjkCharacters } from '~/01.shared/lib/cjk-fonts'
import { isTauriBuild } from '~/01.shared/lib/env'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'

const MAPLE_FAMILY = '\'Maple Mono CN\''

export function useBookCardFonts(getBook: () => Pick<Book, 'title' | 'author'>) {
  const isTextLoading = ref(false)

  if (!isTauriBuild || !document.fonts)
    return isTextLoading

  const fonts = document.fonts
  const settings = useGlobalSettingsStore()

  function loadFont(weight: number, text: string | null | undefined) {
    const font = `${weight} 1rem ${MAPLE_FAMILY}`

    if (text && hasCjkCharacters(text) && !fonts.check(font, text))
      return fonts.load(font, text)
  }

  watchEffect((onCleanup) => {
    if (!settings.effectiveAppFont.startsWith(MAPLE_FAMILY)) {
      isTextLoading.value = false

      return
    }

    const { title, author } = getBook()
    const pending = [loadFont(600, title), loadFont(400, author)].filter(font => font !== undefined)

    isTextLoading.value = pending.length > 0

    if (!pending.length)
      return

    let active = true

    onCleanup(() => {
      active = false
    })
    void Promise.allSettled(pending).then(() => {
      if (active)
        isTextLoading.value = false
    })
  })

  return isTextLoading
}
