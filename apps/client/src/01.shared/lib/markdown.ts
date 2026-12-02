import type { Tokens } from 'marked'
import { Marked } from 'marked'
import { sanitizeHtml } from './sanitize-html'

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function isBulletLine(line: string): boolean {
  return /^\s*[-*]\s+/.test(line)
}

function isOrderedLine(line: string): boolean {
  return /^\s*\d+\.\s+/.test(line)
}

function isQuoteLine(line: string): boolean {
  return /^\s*>\s?/.test(line)
}

function isFenceLine(line: string): boolean {
  return /^\s*```/.test(line)
}

function isTableRowLine(line: string): boolean {
  const trimmed = line.trim()

  return trimmed.includes('|') && trimmed.length > 0
}

function isPlainLine(line: string): boolean {
  const trimmed = line.trim()

  return trimmed.length > 0
    && !isBulletLine(line)
    && !isOrderedLine(line)
    && !isQuoteLine(line)
    && !isFenceLine(line)
    && !/^\s/.test(line)
}

/**
 * Separates tight lists, blockquotes, and tables from an immediately following
 * unindented plain line so LLM responses without blank lines render clean block
 * boundaries. Runs in strict O(n) time without backtracking regexes.
 */
const MAX_BLOCKQUOTE_DEPTH = 10

/**
 * Caps consecutive leading blockquote markers (`> > > ...`) per line to prevent
 * stack overflow in recursive blockquote parsing on pathological inputs.
 */
function capBlockquoteDepth(line: string): string {
  let depth = 0
  let cursor = 0

  while (cursor < line.length) {
    while (cursor < line.length && (line[cursor] === ' ' || line[cursor] === '\t'))
      cursor++

    if (line[cursor] !== '>')
      break

    depth++
    cursor++

    if (depth >= MAX_BLOCKQUOTE_DEPTH) {
      const rest = line.slice(cursor).replace(/^[\s>]+/, '')

      return `${'> '.repeat(MAX_BLOCKQUOTE_DEPTH)}${rest}`
    }
  }

  return line
}

function shouldInsertBlankLineAfter(line: string, next: string): boolean {
  if (!isPlainLine(next))
    return false

  if (isBulletLine(line) || isOrderedLine(line) || isQuoteLine(line))
    return true

  return isTableRowLine(line) && !isTableRowLine(next)
}

function normalizeTightBlocks(input: string): string {
  const lines = input.replace(/\r\n?/g, '\n').split('\n')
  const output: string[] = []
  let inFence = false

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]
    const line = inFence ? rawLine : capBlockquoteDepth(rawLine)
    output.push(line)

    if (isFenceLine(line)) {
      inFence = !inFence
      continue
    }

    if (!inFence && i + 1 < lines.length && shouldInsertBlankLineAfter(line, lines[i + 1]))
      output.push('')
  }

  return output.join('\n')
}

function normalizeLangClass(lang?: string): string {
  const raw = (lang || '').trim().split(/\s+/)[0] || ''
  const safe = raw.toLowerCase().replace(/[^a-z0-9_+-]/g, '')

  return safe ? `language-${safe}` : 'language-javascript'
}

const markdownEngine = new Marked({
  gfm: true,
  breaks: true,
  tokenizer: {
    // Disable Setext headings so "line\n---" always renders as a divider (<hr>)
    lheading() {
      return undefined
    },
  },
  renderer: {
    html(token: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(token.raw)
    },
    code(token: Tokens.Code) {
      const langClass = normalizeLangClass(token.lang)
      const escaped = escapeHtml(token.text)

      return `<pre class="chat-code-block ${langClass}"><code class="chat-code ${langClass}">${escaped}</code></pre>`
    },
    codespan(token: Tokens.Codespan) {
      return `<code class="chat-code">${escapeHtml(token.text)}</code>`
    },
    heading(token: Tokens.Heading) {
      const level = Math.min(4, Math.max(1, token.depth))
      const content = this.parser.parseInline(token.tokens)

      return `<h${level}>${content}</h${level}>`
    },
    hr() {
      return '<hr>'
    },
    link(token: Tokens.Link) {
      const label = this.parser.parseInline(token.tokens)
      const href = escapeHtml(token.href || '')
      const isExternal = /^https?:\/\//i.test(token.href || '')
      const extraAttrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : ''

      return `<a href="${href}"${extraAttrs}>${label}</a>`
    },
    blockquote(token: Tokens.Blockquote) {
      const inner = this.parser.parse(token.tokens).replace(/(?:<br>)+$/g, '')

      return `<blockquote>${inner}</blockquote>`
    },
    list(token: Tokens.List) {
      const tag = token.ordered ? 'ol' : 'ul'
      const items = token.items.map(item => this.listitem(item)).join('')

      return `<${tag}>${items}</${tag}>`
    },
    listitem(token: Tokens.ListItem) {
      const inner = this.parser.parseInline(token.tokens).replace(/(?:<br>)+$/g, '')

      return `<li>${inner}</li>`
    },
    paragraph(token: Tokens.Paragraph) {
      return `${this.parser.parseInline(token.tokens)}<br>`
    },
    table(token: Tokens.Table) {
      const headerHtml = token.header
        .map((cell, idx) => {
          const align = token.align[idx] ? ` align="${token.align[idx]}"` : ''

          return `<th${align}>${this.parser.parseInline(cell.tokens)}</th>`
        })
        .join('')

      const bodyHtml = token.rows
        .map(row => `<tr>${row
          .map((cell, colIdx) => {
            const align = token.align[colIdx] ? ` align="${token.align[colIdx]}"` : ''

            return `<td${align}>${this.parser.parseInline(cell.tokens)}</td>`
          })
          .join('')}</tr>`)
        .join('')

      return `<table class="markdown-table"><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`
    },
  },
})

function stripRedundantBoundaryBreaks(html: string): string {
  return html
    .replace(/<br>(?=<(?:h[1-6]|ul|ol|blockquote|table|hr|pre)\b)/g, '')
    .replace(/(?:<br>)+$/g, '')
    .trim()
}

export function formatMarkdown(text: string): string {
  if (!text || !text.trim())
    return ''

  const normalized = normalizeTightBlocks(text.trim())
  const rendered = markdownEngine.parse(normalized, { async: false })
  const cleaned = stripRedundantBoundaryBreaks(rendered)

  return sanitizeHtml(cleaned, 'markdown')
}
