export const CJK_WEIGHTS = ['regular', 'medium', 'semibold'] as const

function isCjkCodeUnit(code: number): boolean {
  if (code >= 0x3000 && code <= 0x30FF)
    return true

  if (code >= 0x3400 && code <= 0x4DBF)
    return true

  if (code >= 0x4E00 && code <= 0x9FFF)
    return true

  return code >= 0xF900 && code <= 0xFAFF
}

/**
 * Matches actual CJK ideographs, Hiragana, Katakana, and CJK punctuation
 * without false-triggering on emoji surrogate pairs (0xD800-0xDFFF) or Hangul.
 */
export function hasCjkCharacters(text: string | null | undefined): boolean {
  if (!text)
    return false

  for (let i = 0; i < text.length; i++) {
    if (isCjkCodeUnit(text.charCodeAt(i)))
      return true
  }

  return false
}

/**
 * Resolves font stylesheet URLs against the application root so nested SPA
 * routes like `/book/123` never issue 404 requests to `/book/fonts/...`.
 */
export function resolveCjkCssUrl(weight: string, baseUrl?: string): string {
  const relative = `fonts/split-v2/${weight}/result-cjk.css`

  if (baseUrl) {
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`

    return new URL(relative, normalizedBase).href
  }

  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol))
    return new URL(`/${relative}`, window.location.origin).href

  return new URL(`./${relative}`, document.baseURI).href
}

export interface CjkFontsController {
  disconnect: () => void
  isLoaded: () => boolean
}

export function initCjkFontsLoader(doc: Document = document): CjkFontsController {
  let loaded = false
  let observer: MutationObserver | null = null

  function loadCjkCss(): void {
    if (loaded)
      return

    loaded = true
    observer?.disconnect()
    observer = null

    for (const weight of CJK_WEIGHTS) {
      const href = resolveCjkCssUrl(weight)

      if (doc.head.querySelector(`link[rel="stylesheet"][href="${href}"]`))
        continue

      const link = doc.createElement('link')
      link.rel = 'stylesheet'
      link.href = href
      doc.head.appendChild(link)
    }
  }

  function scanBodyForCjk(): boolean {
    if (!doc.body)
      return false

    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()

    while (node) {
      if (hasCjkCharacters(node.textContent)) {
        loadCjkCss()

        return true
      }

      node = walker.nextNode()
    }

    return false
  }

  function checkNode(node: Node): boolean {
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.ELEMENT_NODE) {
      if (hasCjkCharacters(node.textContent)) {
        loadCjkCss()

        return true
      }
    }

    return false
  }

  function start(): void {
    if (loaded || !doc.body)
      return

    if (scanBodyForCjk())
      return

    // Ensure only a single MutationObserver is ever active
    if (observer)
      return

    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const addedNode of mutation.addedNodes) {
          if (checkNode(addedNode))
            return
        }

        if (mutation.type === 'characterData' && checkNode(mutation.target))
          return
      }
    })

    observer.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    })
  }

  if (doc.body)
    start()
  else
    doc.addEventListener('DOMContentLoaded', start, { once: true })

  return {
    disconnect() {
      observer?.disconnect()
      observer = null
    },
    isLoaded() {
      return loaded
    },
  }
}
