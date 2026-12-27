import { lazyComponent } from '~/01.shared/lib/lazy-component'

export const AiExamplesModal = lazyComponent(() => import('./ui/modal/ai-examples-modal.vue'))
export const BubblePopover = lazyComponent(() => import('./ui/popover/bubble-popover.vue'))
export const GrammarPopover = lazyComponent(() => import('./ui/popover/grammar-popover.vue'))
export const LlmChatModal = lazyComponent(() => import('./ui/modal/llm-chat-modal.vue'))
export const PageAnalysisModal = lazyComponent(() => import('./ui/modal/page-analysis-modal.vue'))
export const SelectionTooltip = lazyComponent(() => import('./ui/selection-tooltip.vue'))
export const SentenceAnalysis = lazyComponent(() => import('./ui/sentence-analysis.vue'))
export const WordPopover = lazyComponent(() => import('./ui/popover/word-popover.vue'))
