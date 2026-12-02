import type {
  SegmentedTokenItem as CoreSegmentedTokenItem,
  TokenSentenceGroup as CoreTokenSentenceGroup,
} from '@injurka/insight-book-analyzer-core'
import type { LexemeToken, SyllableTonePoint } from '../../modules/chinese-analyzer/model'
import {
  groupTokensBySentence as coreGroupTokensBySentence,
  splitRhythmIntoSentenceRows as coreSplitRhythmIntoSentenceRows,
  groupUnitsBySentence,
  splitFormulaIntoLines,
  splitTextIntoSentenceLines,
} from '@injurka/insight-book-analyzer-core'

export type SegmentedTokenItem = CoreSegmentedTokenItem<LexemeToken>
export type TokenSentenceGroup = CoreTokenSentenceGroup<LexemeToken>

export interface SyllableSentenceGroup {
  sentenceIndex: number
  syllables: SyllableTonePoint[]
  endPunctuation: string
}

const SENTENCE_END_PUNCT_RE = /[。！？!?；;\n]/
const TRAILING_PUNCT_CHAR_RE = /[，,、：:；;。！？!?.…—–\-~”’」』》）)]/

export { splitFormulaIntoLines, splitTextIntoSentenceLines }

export function groupTokensBySentence(hanzi: string, tokens: LexemeToken[]): TokenSentenceGroup[] {
  return coreGroupTokensBySentence(hanzi, tokens, {
    getTokenText: token => token.hanzi,
    sentenceEndPunctRe: SENTENCE_END_PUNCT_RE,
    trailingPunctCharRe: TRAILING_PUNCT_CHAR_RE,
  })
}

export function splitRhythmIntoSentenceRows(rhythmGrouping: string): string[][] {
  return coreSplitRhythmIntoSentenceRows(rhythmGrouping, /(?<=[。！？!?；;])\s*(?:\/\s*)?/)
}

export function groupSyllablesBySentence(hanzi: string, syllables: SyllableTonePoint[]): SyllableSentenceGroup[] {
  return groupUnitsBySentence(hanzi, syllables, {
    getTokenText: syl => syl.hanzi,
    sentenceEndPunctRe: SENTENCE_END_PUNCT_RE,
    trailingPunctCharRe: TRAILING_PUNCT_CHAR_RE,
  }).map(group => ({
    sentenceIndex: group.sentenceIndex,
    syllables: group.units,
    endPunctuation: group.endPunctuation,
  }))
}
