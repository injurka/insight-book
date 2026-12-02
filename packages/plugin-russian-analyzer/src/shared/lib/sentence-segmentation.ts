import type {
  SegmentedTokenItem as CoreSegmentedTokenItem,
  TokenSentenceGroup as CoreTokenSentenceGroup,
} from '@injurka/insight-book-analyzer-core'
import type { RussianLexemeToken, WordPhoneticCard } from '../../modules/russian-analyzer/model'
import {
  groupTokensBySentence as coreGroupTokensBySentence,
  splitRhythmIntoSentenceRows as coreSplitRhythmIntoSentenceRows,
  groupUnitsBySentence,
  splitFormulaIntoLines,
  splitTextIntoSentenceLines,
} from '@injurka/insight-book-analyzer-core'
import { stripStressMarks } from './russian-utils'

export type SegmentedTokenItem = CoreSegmentedTokenItem<RussianLexemeToken>
export type TokenSentenceGroup = CoreTokenSentenceGroup<RussianLexemeToken>

export interface WordCardSentenceGroup {
  sentenceIndex: number
  cards: WordPhoneticCard[]
  endPunctuation: string
}

const SENTENCE_END_PUNCT_RE = /[.!?…;。！？；\n]/
const TRAILING_PUNCT_CHAR_RE = /[.,!?;:…—–\-"»”’)\]]/

export { splitFormulaIntoLines, splitTextIntoSentenceLines }

export function groupTokensBySentence(plainText: string, tokens: RussianLexemeToken[]): TokenSentenceGroup[] {
  const normalizedSource = stripStressMarks(plainText)

  return coreGroupTokensBySentence(normalizedSource, tokens, {
    getTokenText: token => token.word,
    normalizeSource: src => src.toLowerCase(),
    normalizeNeedle: word => stripStressMarks(word).toLowerCase(),
    sentenceEndPunctRe: SENTENCE_END_PUNCT_RE,
    trailingPunctCharRe: TRAILING_PUNCT_CHAR_RE,
    stopWhitespaceAfterPunct: true,
  })
}

export function splitRhythmIntoSentenceRows(rhythmGrouping: string): string[][] {
  return coreSplitRhythmIntoSentenceRows(rhythmGrouping, /(?<=[.!?…;。！？；])\s*(?:\/\s*)?/)
}

export function groupWordCardsBySentence(plainText: string, cards: WordPhoneticCard[]): WordCardSentenceGroup[] {
  const normalizedSource = stripStressMarks(plainText)

  return groupUnitsBySentence(normalizedSource, cards, {
    getTokenText: card => card.word,
    normalizeSource: src => src.toLowerCase(),
    normalizeNeedle: word => stripStressMarks(word).toLowerCase(),
    sentenceEndPunctRe: SENTENCE_END_PUNCT_RE,
    trailingPunctCharRe: TRAILING_PUNCT_CHAR_RE,
    stopWhitespaceAfterPunct: true,
  }).map(group => ({
    sentenceIndex: group.sentenceIndex,
    cards: group.units,
    endPunctuation: group.endPunctuation,
  }))
}
