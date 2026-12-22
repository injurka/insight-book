export interface ModelMessagePart {
  type: string
  text?: string
  image_url?: { url: string }
}

export interface ModelMessage {
  jpegImages?: string[]
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | ModelMessagePart[]
}

export interface LexicalWordData {
  word: string
  pos: string
  count: number
  pageCount?: number
  forms?: string[]
}

export interface LexicalDataGroup {
  nouns: LexicalWordData[]
  verbs: LexicalWordData[]
  adjs: LexicalWordData[]
  properNouns: LexicalWordData[]
  rareWords: LexicalWordData[]
  version?: number
  phrases?: LexicalWordData[]
  words?: LexicalWordData[]
  metrics?: {
    tokens: number
    contentTokens: number
    vocabulary: number
    pages: number
    sampleSize: number
    diversity: number | null
    rareLimit: number
    tagged: boolean
  }
}

export interface BookStats {
  bookId: number
  description: string
  difficulty: string
  tags: string[]
  totalChars: number
  uniqueChars: number
  totalSentences?: number
  totalWords?: number
  posDistribution?: Record<string, number> | null
  topWords?: LexicalWordData[] | LexicalDataGroup | null
  lexicalDiversity?: number | null
}

export interface Book {
  id: number
  title: string
  author: string | null
  coverUrl: string | null
  localCoverUrl?: string
  filePath: string
  language: string
  totalPages: number
  currentPage: number | null
  createdAt: string
  updatedAt?: string
  userId?: number
  type?: string
  toc?: TocItem[]
  stats?: BookStats | null
  series?: string | null
  seriesNumber?: number | null
  status?: string
  isFavorite?: boolean
  collection?: string | null
  isPublic?: boolean
  textDirection?: string | null
  progressUpdatedAt?: string | null
  analysesCount?: number
  analyzedPages?: number
  cachedSentences?: number
  cachedWords?: number
  cachedTts?: number
  processStatus?: 'processing' | 'ready' | 'error'
  processError?: string | null
}

export interface TocItem {
  imageBytes?: number
  id: string
  href: string
  title: string
  order: number
  level: number
  pageNum?: number
}

export interface TokenizedWord {
  word: string
  pos: string
  lemma?: string
  entity?: boolean
}

export interface TokenizedSentence {
  sentenceId: number
  tokens: TokenizedWord[]
  raw: string
}

export interface PageDictEntry {
  transcription: string
  translation: string
  isUserDict?: boolean
}

export interface OcrBlock {
  id: number
  text: string
  html?: string
  x: number
  y: number
  w: number
  h: number
}

export interface PagePayload {
  nlpLanguage?: string
  nlpVersion?: number
  bookId: number
  pageNum: number
  totalPages: number
  content: string
  pageDictionary?: Record<string, PageDictEntry>
  type?: 'epub' | 'manga'
  imageUrl?: string
  localImageUrl?: string
  imageWidth?: number
  imageHeight?: number
  ocrBlocks?: OcrBlock[]
}

export interface GrammarRule {
  pattern: string
  explanation: string
  example: string
}

export interface VocabItem {
  word: string
  transcription: string
  meaning: string
  usageInContext: string
}

export interface LlmAnalysis {
  transcription: string
  translation: string
  grammarRules: GrammarRule[]
  vocabulary: VocabItem[]
}

export interface DictDeck {
  id: number
  userId: number
  name: string
  language: string
  targetLanguage: string
  createdAt: string
}

export interface CatalogDeck {
  id: number
  name: string
  language: string
  targetLanguage: string
  wordCount: number
  description?: string
  author?: string
  difficulty?: string
}

export interface CatalogWord {
  id: number
  word: string
  translation?: string
  transcription?: string
}

export interface WordEncounter {
  id: number
  wordId: number
  bookId: number | null
  sentence: string
  createdAt: string
  bookTitle?: string
  book?: { title: string }
}

export interface UserDictItem {
  id: number
  deckIds: number[]
  word: string
  transcription: string | null
  translation: string | null
  language: string
  targetLanguage: string
  notes: string | null
  tags: string | null
  difficulty: string | null
  grammarNote: string | null
  vocabularyNote: string | null

  // FSRS Fields
  state: number
  due: string
  stability: number
  difficultyFsrs: number
  scheduledDays: number
  reps: number
  lapses: number
  lastReview: string | null
  learningSteps: number

  createdAt: string
  updatedAt: string

  encounters?: WordEncounter[]
}

export interface LlmConfig {
  deviceId?: string
  deviceGenerate?: (messages: ModelMessage[]) => Promise<string>
  url: string
  key?: string
  model?: string
  fallbackModel?: string
  ttsModel?: string
  fallbackTtsModel?: string
  ttsUrl?: string
  ttsKey?: string
  sttModel?: string
  fallbackSttModel?: string
  sttUrl?: string
  sttKey?: string
  ocrModel?: string
  ocrRefinementModel?: string
  ocrUrl?: string
  ocrKey?: string
  isAggregator?: boolean
  isCustom?: boolean
}

export interface WordExample {
  type: string
  original: string
  transcription: string
  translation: string
  literal_translation: string
}

export interface WordCollocation {
  original: string
  transcription: string
  translation: string
}

export interface WordRelationItem {
  word: string
  transcription: string
  translation: string
}

export interface WordRelations {
  synonyms?: WordRelationItem[]
  antonyms?: WordRelationItem[]
}

export interface GeneratedWordExamples {
  word: string
  transcription: string
  main_translations: string[]
  vocabulary?: VocabItem[]
  mnemonics?: string
  grammar_note?: string
  examples?: WordExample[]
  collocations?: WordCollocation[]
  relations?: WordRelations
}

export interface WordAutoFillResponse {
  transcription: string
  translation: string
  difficulty: string
  tags: string
  grammarNote: string
  vocabularyNote: string
}

export interface OpdsCatalog {
  id: number
  userId: number
  title: string
  url: string
  createdAt: string
}

export interface OpdsLink {
  rel: string
  href: string
  type: string
  title?: string
}

export interface OpdsEntry {
  title: string
  author: string
  content: string
  links: OpdsLink[]
}

export interface OpdsFeed {
  title: string
  links: OpdsLink[]
  entries: OpdsEntry[]
}

export interface BatchAnalysisRequest {
  id: string
  sentence: string
  context?: string
  type?: 'sentence' | 'word'
}

export interface BatchAnalysisResponse {
  id: string
  analysis: LlmAnalysis
}

export interface UserData {
  id: number
  username: string
  role?: string
  usedTokens?: number
  tokenLimit?: number | null
  usedBooks?: number
  bookLimit?: number | null
  pushTargetDeckId?: number | null
  pushTimeStart?: string
  pushTimeEnd?: string
  pushCount?: number
  timezone?: string
  uiLanguage?: string
  avatarUrl?: string
}

export interface QuizQuestion {
  type: 'choice' | 'cloze' | 'reorder'
  question: string
  options: string[]
  correctAnswer: string
  explanation: string
  acceptableAnswers?: string[]
}

export type DeepDiveQuizResponse = Record<string, unknown>

// --- Service-specific internal interfaces ---

export interface OcrBlock {
  id: number
  text: string
  x: number
  y: number
  w: number
  h: number
}

export interface OpenAiMessageContent {
  type: string
  text?: string
  image_url?: { url: string }
}

export interface GlmOcrLayoutDetail {
  content: string
  bbox_2d: [number, number, number, number]
}

export interface OpenAiResponse {
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
  }
  choices?: {
    message?: {
      content?: string
    }
    glm_ocr_detail?: {
      layout_details?: GlmOcrLayoutDetail[][]
    }
  }[]
}

export interface LanguageTokenizer {
  tokenize: (text: string) => Promise<TokenizedWord[]> | TokenizedWord[]
}

export interface EpubManifestItem {
  properties?: string
  id?: string
  href?: string
  mediaType?: string
}

export interface EpubTocItemRaw {
  id?: string
  href?: string
  title?: string
  order?: number
  level?: number
}

export interface EpubInstance {
  metadata?: {
    cover?: string
    language?: string | string[]
    title?: string
    creator?: string
  }
  manifest?: Record<string, EpubManifestItem>
  toc?: EpubTocItemRaw[]
  spine?: {
    contents: { id: string, href: string }[]
  }
  getImage: (id: string, callback: (err: Error | null, data: Buffer, mimeType: string) => void) => void
  getChapterRaw: EpubInstance['getChapter']
  getChapter: (id: string, callback: (err: Error | null, html: string) => void) => void
  on: (event: string, callback: (...args: unknown[]) => void) => void
  parse: () => void
}
