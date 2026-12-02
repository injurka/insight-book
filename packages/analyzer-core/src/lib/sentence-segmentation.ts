export interface SegmentableToken {
  sentenceIndex?: number
  trailingPunctuation?: string
}

export interface SegmentedTokenItem<TToken> {
  token: TToken
  trailingPunctuation: string
}

export interface TokenSentenceGroup<TToken> {
  sentenceIndex: number
  items: SegmentedTokenItem<TToken>[]
}

export interface UnitSentenceGroup<TUnit> {
  sentenceIndex: number
  units: TUnit[]
  endPunctuation: string
}

export interface SegmentationConfig<TToken> {
  getTokenText: (token: TToken) => string
  normalizeSource?: (source: string) => string
  normalizeNeedle?: (needle: string) => string
  sentenceEndPunctRe: RegExp
  trailingPunctCharRe: RegExp
  stopWhitespaceAfterPunct?: boolean
}

function readFollowingPunctuation(
  source: string,
  startIndex: number,
  trailingPunctCharRe: RegExp,
  stopWhitespaceAfterPunct: boolean,
): { punct: string, nextCursor: number } {
  let idx = startIndex
  let punct = ''

  while (idx < source.length) {
    const ch = source[idx]

    if (trailingPunctCharRe.test(ch) || ch === '\n') {
      punct += ch
      idx++
    }
    else if (ch === ' ' || ch === '\t') {
      if (stopWhitespaceAfterPunct && punct.length > 0)
        break

      idx++
    }
    else {
      break
    }
  }

  return { punct: punct.trim(), nextCursor: idx }
}

function hasExplicitSentenceIndices<TToken extends SegmentableToken>(tokens: TToken[]): boolean {
  const indices = new Set(tokens
    .map(t => t.sentenceIndex)
    .filter((idx): idx is number => typeof idx === 'number' && Number.isFinite(idx)))

  return indices.size > 1
}

function groupByExplicitIndices<TToken extends SegmentableToken>(tokens: TToken[]): TokenSentenceGroup<TToken>[] {
  const groups = new Map<number, SegmentedTokenItem<TToken>[]>()

  for (const token of tokens) {
    const sIdx = typeof token.sentenceIndex === 'number' ? token.sentenceIndex : 0
    const list = groups.get(sIdx) ?? []
    list.push({
      token,
      trailingPunctuation: token.trailingPunctuation ?? '',
    })
    groups.set(sIdx, list)
  }

  return Array.from(groups.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([sentenceIndex, items]) => ({ sentenceIndex, items }))
}

function advanceCursorToToken(source: string, cursor: number, needle: string): number {
  if (!needle)
    return cursor

  const found = source.indexOf(needle, cursor)

  if (found !== -1)
    return found + needle.length

  return cursor
}

function resolveNeedle<TToken>(token: TToken, config: SegmentationConfig<TToken>): string {
  const raw = config.getTokenText(token)

  return config.normalizeNeedle ? config.normalizeNeedle(raw) : raw
}

function groupTokensByPunctuation<TToken extends SegmentableToken>(sourceText: string, tokens: TToken[], config: SegmentationConfig<TToken>): TokenSentenceGroup<TToken>[] {
  const normalizedSource = config.normalizeSource ? config.normalizeSource(sourceText) : sourceText
  const stopWhitespace = config.stopWhitespaceAfterPunct ?? false
  const groups: TokenSentenceGroup<TToken>[] = []
  let currentItems: SegmentedTokenItem<TToken>[] = []
  let sentenceIndex = 0
  let cursor = 0

  for (const token of tokens) {
    const explicitPunct = token.trailingPunctuation?.trim() ?? ''
    cursor = advanceCursorToToken(normalizedSource, cursor, resolveNeedle(token, config))
    const scanned = readFollowingPunctuation(
      sourceText,
      cursor,
      config.trailingPunctCharRe,
      stopWhitespace,
    )
    cursor = scanned.nextCursor

    const trailingPunctuation = explicitPunct || scanned.punct
    currentItems.push({ token, trailingPunctuation })

    if (config.sentenceEndPunctRe.test(trailingPunctuation)) {
      groups.push({ sentenceIndex, items: currentItems })
      currentItems = []
      sentenceIndex++
    }
  }

  if (currentItems.length > 0)
    groups.push({ sentenceIndex, items: currentItems })

  return groups
}

export function groupTokensBySentence<TToken extends SegmentableToken>(sourceText: string, tokens: TToken[], config: SegmentationConfig<TToken>): TokenSentenceGroup<TToken>[] {
  if (tokens.length === 0)
    return []

  if (hasExplicitSentenceIndices(tokens))
    return groupByExplicitIndices(tokens)

  return groupTokensByPunctuation(sourceText, tokens, config)
}

export function groupUnitsBySentence<TUnit>(sourceText: string, units: TUnit[], config: SegmentationConfig<TUnit>): UnitSentenceGroup<TUnit>[] {
  if (units.length === 0)
    return []

  const normalizedSource = config.normalizeSource ? config.normalizeSource(sourceText) : sourceText
  const groups: UnitSentenceGroup<TUnit>[] = []
  let current: TUnit[] = []
  let sentenceIndex = 0
  let cursor = 0

  for (const unit of units) {
    const rawNeedle = config.getTokenText(unit)
    const needle = config.normalizeNeedle ? config.normalizeNeedle(rawNeedle) : rawNeedle

    cursor = advanceCursorToToken(normalizedSource, cursor, needle)
    const scanned = readFollowingPunctuation(
      sourceText,
      cursor,
      config.trailingPunctCharRe,
      config.stopWhitespaceAfterPunct ?? false,
    )
    cursor = scanned.nextCursor
    current.push(unit)

    if (config.sentenceEndPunctRe.test(scanned.punct)) {
      groups.push({
        sentenceIndex,
        units: current,
        endPunctuation: scanned.punct,
      })
      current = []
      sentenceIndex++
    }
  }

  if (current.length > 0) {
    groups.push({
      sentenceIndex,
      units: current,
      endPunctuation: '',
    })
  }

  return groups
}

export function splitTextIntoSentenceLines(text: string): string[] {
  const clean = text.trim()

  if (!clean)
    return []

  if (clean.includes('\n'))
    return clean.split(/\n+/).map(line => line.trim()).filter(Boolean)

  return clean
    .split(/(?<=[.!?。！？…])\s+/)
    .map(line => line.replace(/^\/\s*/, '').trim())
    .filter(Boolean)
}

function isTopLevelFormulaBreak(formula: string, index: number, depth: number): number {
  if (depth !== 0)
    return 0

  const ch = formula[index]

  if (ch === '\n' || ch === ';' || ch === '；' || ch === '|')
    return 1

  if (formula.slice(index, index + 3) === ' / ')
    return 3

  return 0
}

function updateBracketDepth(ch: string, depth: number): number {
  if (ch === '[' || ch === '(' || ch === '（')
    return depth + 1

  if (ch === ']' || ch === ')' || ch === '）')
    return Math.max(0, depth - 1)

  return depth
}

export function splitFormulaIntoLines(formula: string): string[] {
  const clean = formula.trim()

  if (!clean)
    return []

  const parts: string[] = []
  let buffer = ''
  let depth = 0

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    const breakLen = isTopLevelFormulaBreak(clean, i, depth)

    if (breakLen > 0) {
      if (buffer.trim())
        parts.push(buffer.trim())

      buffer = ''
      i += breakLen - 1
      continue
    }

    depth = updateBracketDepth(ch, depth)
    buffer += ch
  }

  if (buffer.trim())
    parts.push(buffer.trim())

  return parts.length > 0 ? parts : [clean]
}

export function splitRhythmIntoSentenceRows(rhythmGrouping: string, sentenceSplitRe = /(?<=[。！？!?；;.…])\s*(?:\/\s*)?/): string[][] {
  const clean = rhythmGrouping.trim()

  if (!clean)
    return []

  const rawLines = clean.includes('\n')
    ? clean.split(/\n+/)
    : clean.split(sentenceSplitRe)

  return rawLines
    .map(line => line.split('/').map(seg => seg.trim()).filter(Boolean))
    .filter(segments => segments.length > 0)
}
