import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useBookCardFonts } from './use-book-card-fonts'

vi.mock('~/01.shared/lib/env', () => ({ isTauriBuild: true }))
vi.mock('~/01.shared/store/settings.store', () => ({
  useGlobalSettingsStore: () => ({ effectiveAppFont: '\'Maple Mono CN\', monospace' }),
}))

function setupFonts() {
  const check = vi.fn(() => false)
  const load = vi.fn<(font: string, text: string) => Promise<FontFace[]>>()

  vi.stubGlobal('document', { fonts: { check, load } })

  return { check, load }
}

describe('useBookCardFonts', () => {
  const scopes: ReturnType<typeof effectScope>[] = []

  function watchBook(getBook: Parameters<typeof useBookCardFonts>[0]) {
    const scope = effectScope()

    scopes.push(scope)

    return scope.run(() => useBookCardFonts(getBook))!
  }

  afterEach(() => {
    scopes.splice(0).forEach(scope => scope.stop())
    vi.unstubAllGlobals()
  })

  it('keeps the placeholders until both CJK faces have settled', async () => {
    const { load } = setupFonts()
    const title = Promise.withResolvers<FontFace[]>()
    const author = Promise.withResolvers<FontFace[]>()

    load.mockReturnValueOnce(title.promise).mockReturnValueOnce(author.promise)

    const loading = watchBook(() => ({ title: '我在北京送快递', author: '胡安焉' }))

    expect(loading.value).toBe(true)
    expect(load).toHaveBeenNthCalledWith(1, '600 1rem \'Maple Mono CN\'', '我在北京送快递')
    expect(load).toHaveBeenNthCalledWith(2, '400 1rem \'Maple Mono CN\'', '胡安焉')

    title.resolve([])
    await title.promise
    await nextTick()
    expect(loading.value).toBe(true)
    author.reject(new Error('Font unavailable'))
    await vi.waitFor(() => expect(loading.value).toBe(false))
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shows Latin text and prepared CJK text immediately', () => {
    const { check, load } = setupFonts()

    check.mockReturnValue(true)

    const loading = watchBook(() => ({ title: '我在北京送快递', author: 'Author' }))

    expect(loading.value).toBe(false)
    expect(check).toHaveBeenCalledTimes(1)
    expect(load).not.toHaveBeenCalled()
  })

  it('ignores a previous book’s font result when the card changes', async () => {
    const { load } = setupFonts()
    const previous = Promise.withResolvers<FontFace[]>()
    const current = Promise.withResolvers<FontFace[]>()
    const title = ref('中文')

    load.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)

    const loading = watchBook(() => ({ title: title.value, author: null }))

    title.value = '你好'
    await nextTick()
    previous.resolve([])
    await previous.promise
    await nextTick()
    expect(loading.value).toBe(true)

    current.resolve([])
    await vi.waitFor(() => expect(loading.value).toBe(false))
  })
})
