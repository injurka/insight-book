import type { Config } from 'dompurify'
import DOMPurify from 'dompurify'

export type SanitizeHtmlMode = 'default' | 'inline' | 'markdown' | 'reader' | 'manga'

const SAFE_LINK_URI_REGEXP = /^(?:(?:https?|mailto|tel):|\/(?!\/)|#)/i
const SAFE_MEDIA_URI_REGEXP = /^(?:(?:https?|blob):|\/(?!\/)|data:image\/(?:png|jpe?g|gif|webp|avif);base64,)/i

let hooksRegistered = false

function sanitizeUriAttribute(node: Element, attr: 'href' | 'src', pattern: RegExp): void {
  if (!node.hasAttribute(attr))
    return

  const value = (node.getAttribute(attr) || '').trim()

  if (value && !pattern.test(value))
    node.removeAttribute(attr)
}

function hardenBlankTargetRel(node: Element): void {
  if (node.tagName !== 'A' || node.getAttribute('target') !== '_blank')
    return

  const existing = node.getAttribute('rel') || ''
  const tokens = new Set(existing.split(/\s+/).filter(Boolean))
  tokens.add('noopener')
  tokens.add('noreferrer')
  node.setAttribute('rel', [...tokens].join(' '))
}

function ensureDomPurifyHooks(): void {
  if (hooksRegistered || typeof DOMPurify.addHook !== 'function')
    return

  hooksRegistered = true
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    sanitizeUriAttribute(node, 'href', SAFE_LINK_URI_REGEXP)
    sanitizeUriAttribute(node, 'src', SAFE_MEDIA_URI_REGEXP)
    hardenBlankTargetRel(node)
  })
}

const DEFAULT_CONFIG: Config = {
  ALLOWED_TAGS: [
    'a',
    'b',
    'blockquote',
    'br',
    'code',
    'del',
    'div',
    'em',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'hr',
    'i',
    'li',
    'mark',
    'ol',
    'p',
    'pre',
    'rp',
    'rt',
    'ruby',
    's',
    'span',
    'strong',
    'sub',
    'sup',
    'table',
    'tbody',
    'td',
    'th',
    'thead',
    'tr',
    'u',
    'ul',
  ],
  ALLOWED_ATTR: ['align', 'class', 'dir', 'href', 'lang', 'rel', 'target', 'title'],
  ALLOW_DATA_ATTR: false,
}

const INLINE_CONFIG: Config = {
  ALLOWED_TAGS: ['b', 'br', 'code', 'del', 'em', 'i', 'mark', 'rp', 'rt', 'ruby', 's', 'span', 'strong', 'sub', 'sup', 'u'],
  ALLOWED_ATTR: ['class', 'dir', 'lang', 'title'],
  ALLOW_DATA_ATTR: false,
}

export const MARKDOWN_PURIFY_CONFIG: Config = {
  ALLOWED_TAGS: [
    'a',
    'blockquote',
    'br',
    'code',
    'del',
    'em',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'hr',
    'li',
    'ol',
    'p',
    'pre',
    'strong',
    'table',
    'tbody',
    'td',
    'th',
    'thead',
    'tr',
    'ul',
  ],
  ALLOWED_ATTR: ['align', 'class', 'href', 'rel', 'target'],
  ALLOW_DATA_ATTR: false,
}

const READER_CONFIG: Config = {
  ADD_ATTR: [
    'data-sent-id',
    'data-raw-sent',
    'data-word',
    'data-pos',
    'data-token-idx',
    'data-tts-text',
    'data-pattern',
    'data-explanation',
    'data-example',
    'data-placeholder-word',
    'data-parallel-id',
    'data-translation-for',
    'aria-hidden',
  ],
  FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'textarea', 'select'],
  FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'srcdoc'],
}

const MANGA_CONFIG: Config = {
  ALLOWED_TAGS: ['b', 'br', 'div', 'em', 'i', 'rp', 'rt', 'ruby', 'span', 'strong'],
  ALLOWED_ATTR: [
    'class',
    'data-sent-id',
    'data-raw-sent',
    'data-word',
    'data-pos',
    'data-token-idx',
    'data-pattern',
    'data-explanation',
    'data-example',
    'data-placeholder-word',
    'aria-hidden',
  ],
  ALLOW_DATA_ATTR: false,
}

const CONFIG_BY_MODE: Record<SanitizeHtmlMode, Config> = {
  default: DEFAULT_CONFIG,
  inline: INLINE_CONFIG,
  markdown: MARKDOWN_PURIFY_CONFIG,
  reader: READER_CONFIG,
  manga: MANGA_CONFIG,
}

export function sanitizeHtml(html: string | null | undefined, mode: SanitizeHtmlMode = 'default'): string {
  if (!html)
    return ''

  ensureDomPurifyHooks()

  return String(DOMPurify.sanitize(html, CONFIG_BY_MODE[mode]))
}
