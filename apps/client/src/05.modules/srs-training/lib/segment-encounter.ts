interface EncounterSegment {
  text: string
  isWordLike: boolean
  isMatch: boolean
}

/** Preserve the source text and treat each occurrence of the reviewed word as one target. */
export function segmentEncounter(text: string, word: string, language: string): EncounterSegment[] {
  const segmenter = new Intl.Segmenter(language || undefined, { granularity: 'word' })
  const segments: EncounterSegment[] = []
  const reviewedWord = word.trim()

  function appendUnmatchedText(value: string) {
    for (const { segment, isWordLike } of segmenter.segment(value))
      segments.push({ text: segment, isWordLike: Boolean(isWordLike), isMatch: false })
  }

  if (!reviewedWord) {
    appendUnmatchedText(text)

    return segments
  }

  const escaped = reviewedWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const matchPattern = /\p{Script=Han}/u.test(reviewedWord)
    ? escaped
    : String.raw`(?<![\p{L}\p{M}\p{N}])${escaped}(?![\p{L}\p{M}\p{N}])`
  let end = 0

  for (const match of text.matchAll(new RegExp(matchPattern, 'giu'))) {
    appendUnmatchedText(text.slice(end, match.index))
    segments.push({ text: match[0], isWordLike: true, isMatch: true })
    end = match.index + match[0].length
  }

  appendUnmatchedText(text.slice(end))

  return segments
}
