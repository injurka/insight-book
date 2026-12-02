export { type StoredHistoryOptions, useStoredAnalyzerHistory } from './composables/use-analyzer-history'
export { useAnalyzerVoice, type VoiceErrorKey } from './composables/use-analyzer-voice'
export { useCanvasViewport } from './composables/use-canvas-viewport'
export { type AnalyzerApiOptions, createAnalyzerApi } from './lib/api'
export {
  groupTokensBySentence,
  groupUnitsBySentence,
  type SegmentableToken,
  type SegmentationConfig,
  type SegmentedTokenItem,
  splitFormulaIntoLines,
  splitRhythmIntoSentenceRows,
  splitTextIntoSentenceLines,
  type TokenSentenceGroup,
  type UnitSentenceGroup,
} from './lib/sentence-segmentation'
export { default as AlternativesSection, type AnalyzerAlternativeItem } from './ui/alternatives-section.vue'
export { default as AnalyzerAudioIcon } from './ui/analyzer-audio-icon.vue'
export {
  type AnalyzerGrammarExample,
  type AnalyzerGrammarPattern,
  default as GrammarPatternsSection,
} from './ui/grammar-patterns-section.vue'
export { default as SentenceSwitcher, type SentenceSwitcherTab } from './ui/sentence-switcher.vue'
export { type AnalyzerUsageContext, default as UsagePragmaticsCard } from './ui/usage-pragmatics-card.vue'
