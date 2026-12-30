import type { ImportKind, ImportStage, WordAnalysisFeedbackReason } from '@injurka/insight-book-contracts'
import { relations, sql } from 'drizzle-orm'
import {
  blob,
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import { ROLES } from '../constants/roles'

export const dumpLogs = sqliteTable('dump_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  prefix: text('prefix').notNull(),
  status: text('status').notNull().default('in-progress'),
  error: text('error'),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
  completedAt: text('completedAt'),
  heartbeat: integer('heartbeat'),
})

export const s3Events = sqliteTable('s3_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  created: integer('created').notNull(),
  target: text('target').notNull(),
  operation: text('operation').notNull(),
  jobId: text('jobId'),
  page: integer('page'),
  bytes: integer('bytes'),
  durationMs: integer('durationMs').notNull(),
  status: integer('status'),
  attempts: integer('attempts'),
  retryDelayMs: integer('retryDelayMs'),
  error: text('error'),
}, table => [index('s3_events_created').on(table.created)])

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  passwordHash: text('passwordHash').notNull(),
  role: text('role').notNull().default(ROLES.USER),

  // Лимиты и подписка
  subscriptionTier: text('subscriptionTier').notNull().default('free'),
  tokenLimit: integer('tokenLimit').default(100000),
  bookLimit: integer('bookLimit').default(3),
  usedTokens: integer('usedTokens').notNull().default(0),
  periodStart: text('periodStart').notNull().default(sql`(datetime('now'))`),

  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
  lastActiveAt: text('lastActiveAt'),

  // PUSH-уведомления
  pushTargetDeckId: integer('pushTargetDeckId'),
  pushTimeStart: text('pushTimeStart').notNull().default('10:00'),
  pushTimeEnd: text('pushTimeEnd').notNull().default('21:00'),
  pushCount: integer('pushCount').notNull().default(1),
  timezone: text('timezone').notNull().default('UTC'),
  uiLanguage: text('uiLanguage').notNull().default('ru'),
  lastPushSentAt: text('lastPushSentAt'),
  avatarUrl: text('avatarUrl'),

  // Auth
  email: text('email').unique(),
  yandexId: text('yandexId').unique(),
})

/** Описание тарифов подписки. Тексты локализованы (en/ru/zh), клиент выбирает нужный язык. */
export const subscriptionTiers = sqliteTable('subscription_tiers', {
  id: text('id').primaryKey(),
  sortOrder: integer('sortOrder').notNull().default(0),

  // Нелокализуемые поля
  icon: text('icon').notNull(),
  price: integer('price').notNull().default(0),
  dailyTokenLimit: integer('dailyTokenLimit'),
  dailyBookLimit: integer('dailyBookLimit'),
  isPopular: integer('isPopular', { mode: 'boolean' }).notNull().default(false),
  gradient: text('gradient').notNull(),
  accentColor: text('accentColor').notNull(),

  // Локализованные тексты (en / ru / zh)
  badgeEn: text('badgeEn').notNull(),
  badgeRu: text('badgeRu').notNull(),
  badgeZh: text('badgeZh').notNull(),
  nameEn: text('nameEn').notNull(),
  nameRu: text('nameRu').notNull(),
  nameZh: text('nameZh').notNull(),
  descriptionEn: text('descriptionEn').notNull(),
  descriptionRu: text('descriptionRu').notNull(),
  descriptionZh: text('descriptionZh').notNull(),
  featuresEn: text('featuresEn', { mode: 'json' }).notNull().$type<string[]>(),
  featuresRu: text('featuresRu', { mode: 'json' }).notNull().$type<string[]>(),
  featuresZh: text('featuresZh', { mode: 'json' }).notNull().$type<string[]>(),
  updatedAt: text('updatedAt').notNull().default(sql`(datetime('now'))`),
})

/** Rotating opaque refresh tokens; only SHA-256 hashes are persisted. */
export const authSessions = sqliteTable('auth_sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at').notNull(),
}, t => [
  index('auth_sessions_expiry_idx').on(t.expiresAt),
])

export const emailConfirmations = sqliteTable('email_confirmations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  email: text('email').notNull(),
  code: text('code').notNull(),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  index('email_confirmations_email_created_idx').on(t.email, t.createdAt),
])

export const limitHistory = sqliteTable('limit_history', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  periodStart: text('periodStart').notNull(),
  periodEnd: text('periodEnd').notNull(),
  usedTokens: integer('usedTokens').notNull().default(0),
  usedBooks: integer('usedBooks').notNull().default(0),
})

export const tokenReservations = sqliteTable('token_reservations', {
  id: text('id').primaryKey(),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  periodStart: text('periodStart').notNull(),
  amount: integer('amount').notNull(),
  expiresAt: integer('expiresAt').notNull(),
}, t => [index('token_reservations_user_idx').on(t.userId, t.periodStart, t.expiresAt)])

export const tokenUsage = sqliteTable('token_usage', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: text('date').notNull(),
  provider: text('provider').notNull().default('unknown'),
  calls: integer('calls').notNull().default(0),
  action: text('action').notNull(),
  model: text('model').notNull(),
  inputTokens: integer('inputTokens').notNull().default(0),
  outputTokens: integer('outputTokens').notNull().default(0),
  audioInputSeconds: real('audioInputSeconds').default(0),
  audioOutputSeconds: real('audioOutputSeconds').default(0),
}, t => [
  index('token_usage_date_idx').on(t.date),
  unique().on(
    t.userId,
    t.date,
    t.action,
    t.model,
    t.provider,
  ),
])

export const llmLogs = sqliteTable('llm_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  action: text('action').notNull(),
  model: text('model').notNull(),
  inputTokens: integer('inputTokens').notNull().default(0),
  outputTokens: integer('outputTokens').notNull().default(0),
  inputText: text('inputText'),
  outputText: text('outputText'),
  audioInputSeconds: real('audioInputSeconds'),
  audioOutputSeconds: real('audioOutputSeconds'),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  index('llm_logs_user_created_idx').on(t.userId, t.createdAt),
  index('llm_logs_created_idx').on(t.createdAt),
])

export const books = sqliteTable('books', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }).default(1),
  type: text('type').notNull().default('epub'),
  title: text('title').notNull(),
  author: text('author'),
  searchTitle: text('searchTitle'),
  searchAuthor: text('searchAuthor'),
  coverUrl: text('coverUrl'),
  filePath: text('filePath').notNull(),
  language: text('language').notNull().default('en'),
  totalPages: integer('totalPages').notNull().default(0),
  toc: text('toc'),
  series: text('series'),
  seriesNumber: integer('seriesNumber'),

  isPublic: integer('isPublic', { mode: 'boolean' }).notNull().default(sql`0`),
  publicStatus: text('publicStatus').notNull().default('private'),
  reviewRevision: integer('reviewRevision').notNull().default(0),
  textDirection: text('textDirection'),

  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updatedAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  index('books_user_id_idx').on(t.userId),
  index('books_public_created_idx').on(t.isPublic, t.createdAt),
])

export const mangaPages = sqliteTable('manga_pages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  bookId: integer('bookId').notNull().references(() => books.id, { onDelete: 'cascade' }),
  pageNum: integer('pageNum').notNull(),
  imageUrl: text('imageUrl').notNull(),
  imageWidth: integer('imageWidth').notNull(),
  imageHeight: integer('imageHeight').notNull(),
  ocrData: text('ocrData'),
  ocrVersion: text('ocrVersion'),
  ocrRevision: text('ocrRevision'),
}, t => [
  unique().on(t.bookId, t.pageNum),
])

export const bookPages = sqliteTable('book_pages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  bookId: integer('bookId').notNull().references(() => books.id, { onDelete: 'cascade' }),
  pageNum: integer('pageNum').notNull(),
  content: text('content').notNull(),
}, t => [
  unique().on(t.bookId, t.pageNum),
])

export const readingProgress = sqliteTable('reading_progress', {
  bookId: integer('bookId').notNull().references(() => books.id, { onDelete: 'cascade' }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }).default(1),
  currentPage: integer('currentPage').notNull().default(1),
  status: text('status').notNull().default('reading'),
  isFavorite: integer('isFavorite', { mode: 'boolean' }).notNull().default(sql`0`),
  collection: text('collection'),
  updatedAt: text('updatedAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  primaryKey({ columns: [t.bookId, t.userId] }),
  index('reading_progress_user_updated_idx').on(t.userId, t.updatedAt),
])

export const bookStats = sqliteTable('book_stats', {
  bookId: integer('bookId').primaryKey().references(() => books.id, { onDelete: 'cascade' }),
  description: text('description'),
  difficulty: text('difficulty'),
  tags: text('tags'),
  totalChars: integer('totalChars').default(0),
  uniqueChars: integer('uniqueChars').default(0),
  totalSentences: integer('totalSentences').default(0),
  totalWords: integer('totalWords').default(0),
  posDistribution: text('posDistribution'),
  topWords: text('topWords'),
  lexicalDiversity: integer('lexicalDiversity'),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
})

export const nlpCache = sqliteTable('nlp_cache', {
  bookId: integer('bookId').notNull().references(() => books.id, { onDelete: 'cascade' }),
  pageNum: integer('pageNum').notNull(),
  data: blob('data', { mode: 'buffer' }).notNull(),
}, t => [
  primaryKey({ columns: [t.bookId, t.pageNum] }),
])

export const llmCache = sqliteTable('llm_cache', {
  hasTranslation: integer('hasTranslation', { mode: 'boolean' }),
  sentenceHash: text('sentenceHash').primaryKey(),
  language: text('language').notNull().default('en'),
  sentence: text('sentence').notNull(),
  analysis: blob('analysis', { mode: 'buffer' }).notNull(),
  targetLanguage: text('targetLanguage').notNull().default('ru'),

  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
})

export const bookLlmCache = sqliteTable('book_llm_cache', {
  bookId: integer('bookId').notNull().references(() => books.id, { onDelete: 'cascade' }),
  sentenceHash: text('sentenceHash').notNull().references(() => llmCache.sentenceHash, { onDelete: 'cascade' }),
  type: text('type').notNull().default('sentence'),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  primaryKey({ columns: [t.bookId, t.sentenceHash] }),
  index('book_llm_cache_sentence_hash_idx').on(t.sentenceHash),
])

export const wordAnalysisFeedbackVersions = sqliteTable('word_analysis_feedback_versions', {
  cacheKey: text('cache_key').notNull(),
  revision: text('revision').notNull(),
  word: text('word').notNull(),
  language: text('language').notNull(),
  targetLanguage: text('target_language').notNull(),
  analysis: blob('analysis', { mode: 'buffer' }).notNull(),
}, t => [
  primaryKey({ columns: [t.cacheKey, t.revision] }),
])

export const wordAnalysisFeedback = sqliteTable('word_analysis_feedback', {
  cacheKey: text('cache_key').notNull(),
  revision: text('revision').notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  vote: text('vote', { enum: ['up', 'down'] }).notNull(),
  reason: text('reason').$type<WordAnalysisFeedbackReason>(),
  updatedAt: text('updated_at').notNull(),
}, t => [
  check('word_analysis_feedback_reason_check', sql`${t.reason} IS NULL OR (${t.vote} = 'down' AND ${t.reason} IN ('meaning', 'pronunciation', 'explanation'))`),
  primaryKey({ columns: [t.cacheKey, t.revision, t.userId] }),
  foreignKey({
    columns: [t.cacheKey, t.revision],
    foreignColumns: [wordAnalysisFeedbackVersions.cacheKey, wordAnalysisFeedbackVersions.revision],
    name: 'word_analysis_feedback_version_fk',
  }).onDelete('cascade'),
  index('word_analysis_feedback_user_idx').on(t.userId),
])

export const ttsCache = sqliteTable('tts_cache', {
  model: text('model').notNull().default('unknown'),
  provider: text('provider').notNull().default('unknown'),
  voice: text('voice').notNull().default('unknown'),
  requestedVoice: text('requestedVoice').notNull().default('unknown'),
  textHash: text('textHash').primaryKey(),
  text: text('text').notNull(),
  audioBlob: blob('audioBlob', { mode: 'buffer' }).notNull(),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
}, table => [
  index('tts_cache_model_idx').on(table.model),
  index('tts_cache_text_voice_idx').on(table.text, table.voice),
])

export const bookTtsCache = sqliteTable('book_tts_cache', {
  bookId: integer('bookId').notNull().references(() => books.id, { onDelete: 'cascade' }),
  textHash: text('textHash').notNull().references(() => ttsCache.textHash, { onDelete: 'cascade' }),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  primaryKey({ columns: [t.bookId, t.textHash] }),
])

export const dictDecks = sqliteTable('dict_decks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  language: text('language').notNull().default('en'),
  targetLanguage: text('targetLanguage').notNull().default('ru'),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  index('dict_decks_user_target_lang_idx').on(t.userId, t.targetLanguage),
])

export const userDictionary = sqliteTable('user_dictionary', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }).default(1),
  word: text('word').notNull(),
  transcription: text('transcription'),
  translation: text('translation'),
  language: text('language').notNull().default('en'),
  targetLanguage: text('targetLanguage').notNull().default('ru'),
  notes: text('notes'),
  tags: text('tags'),
  difficulty: text('difficulty'),
  grammarNote: text('grammarNote'),
  vocabularyNote: text('vocabularyNote'),

  // FSRS Fields
  state: integer('state').notNull().default(0), // 0: New, 1: Learning, 2: Review, 3: Relearning
  due: text('due').notNull().default(sql`(datetime('now'))`),
  stability: real('stability').notNull().default(0),
  difficultyFsrs: real('difficultyFsrs').notNull().default(0),
  scheduledDays: integer('scheduledDays').notNull().default(0),
  reps: integer('reps').notNull().default(0),
  lapses: integer('lapses').notNull().default(0),
  lastReview: text('lastReview'),
  learningSteps: integer('learningSteps').notNull().default(0),

  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updatedAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  unique().on(
    t.userId,
    t.word,
    t.language,
    t.targetLanguage,
  ),
  index('user_dictionary_page_idx').on(
    t.userId,
    t.targetLanguage,
    t.updatedAt,
    t.id,
  ),
  index('user_dictionary_user_due_idx').on(t.userId, t.due),
  index('user_dictionary_user_state_idx').on(t.userId, t.state),
])

export const bookDeckDrafts = sqliteTable('book_deck_drafts', {
  id: text('id').primaryKey(),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  bookId: integer('bookId').notNull().references(() => books.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  language: text('language').notNull(),
  targetLanguage: text('targetLanguage').notNull(),
  words: text('words').notNull(),
  deckId: integer('deckId').references(() => dictDecks.id, { onDelete: 'set null' }),
  updatedAt: text('updatedAt').notNull().default(sql`(datetime('now'))`),
}, t => [unique().on(t.userId, t.bookId, t.targetLanguage)])

export const wordToDeck = sqliteTable('word_to_deck', {
  wordId: integer('wordId').notNull().references(() => userDictionary.id, { onDelete: 'cascade' }),
  deckId: integer('deckId').notNull().references(() => dictDecks.id, { onDelete: 'cascade' }),
}, t => [
  primaryKey({ columns: [t.wordId, t.deckId] }),
  index('word_to_deck_deck_id_idx').on(t.deckId),
])

export const wordEncounters = sqliteTable('word_encounters', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  wordId: integer('wordId').notNull().references(() => userDictionary.id, { onDelete: 'cascade' }),
  bookId: integer('bookId').references(() => books.id, { onDelete: 'cascade' }),
  sentence: text('sentence').notNull(),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  unique().on(t.wordId, t.bookId, t.sentence),
  uniqueIndex('word_encounters_without_book_unique').on(t.wordId, t.sentence).where(sql`${t.bookId} is null`),
  index('word_encounters_book_user_idx').on(t.bookId, t.userId),
])

export const dailyActivity = sqliteTable('daily_activity', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: text('date').notNull(),
  wordsAdded: integer('wordsAdded').notNull().default(0),
  wordsReviewed: integer('wordsReviewed').notNull().default(0),
  pagesRead: integer('pagesRead').notNull().default(0),
  activeSeconds: integer('activeSeconds').notNull().default(0),
  readingSeconds: integer('readingSeconds').notNull().default(0),
  srsSeconds: integer('srsSeconds').notNull().default(0),
}, t => [
  unique().on(t.userId, t.date),
])

export const userEvents = sqliteTable('user_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  event: text('event').notNull(),
  meta: text('meta', { mode: 'json' }).$type<Record<string, string | number | boolean | null> | null>(),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  index('user_events_user_created_idx').on(t.userId, t.createdAt),
  index('user_events_event_created_idx').on(t.event, t.createdAt),
  index('user_events_created_idx').on(t.createdAt),
])

export const webPushSubscriptions = sqliteTable('web_push_subscriptions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  keys: text('keys').notNull(),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
})

export const webPushSubscriptionsRelations = relations(webPushSubscriptions, ({ one }) => ({
  user: one(users, { fields: [webPushSubscriptions.userId], references: [users.id] }),
}))

export const highlights = sqliteTable('highlights', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  bookId: integer('bookId').notNull().references(() => books.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  translation: text('translation'),
  note: text('note'),
  color: text('color').notNull().default('#fde047'),
  chapter: text('chapter'),
  mangaAnchor: text('mangaAnchor'),
  pageNum: integer('pageNum').notNull(),
  analysisData: text('analysisData', { mode: 'json' }),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  index('highlights_user_book_idx').on(t.userId, t.bookId),
])

/** Preserve creation identity after the response cache expires, even after deletion. */
export const highlightCreations = sqliteTable('highlight_creations', {
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  highlightId: integer('highlight_id').references(() => highlights.id, { onDelete: 'set null' }),
}, table => [
  primaryKey({ columns: [table.userId, table.key] }),
  index('highlight_creations_highlight_idx').on(table.highlightId),
])

export const customPrompts = sqliteTable('custom_prompts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  prompt: text('prompt').notNull(),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updatedAt').notNull().default(sql`(datetime('now'))`),
})

export const usersRelations = relations(users, ({ many }) => ({
  books: many(books),
  dictionary: many(userDictionary),
  decks: many(dictDecks),
  activity: many(dailyActivity),
  events: many(userEvents),
  progresses: many(readingProgress),

  tokenUsages: many(tokenUsage),
  llmLogs: many(llmLogs),
  highlights: many(highlights),
  customPrompts: many(customPrompts),
}))

export const tokenUsageRelations = relations(tokenUsage, ({ one }) => ({
  user: one(users, { fields: [tokenUsage.userId], references: [users.id] }),
}))

export const llmLogsRelations = relations(llmLogs, ({ one }) => ({
  user: one(users, { fields: [llmLogs.userId], references: [users.id] }),
}))

export const dictDecksRelations = relations(dictDecks, ({ one, many }) => ({
  user: one(users, { fields: [dictDecks.userId], references: [users.id] }),
  words: many(userDictionary),
  wordToDecks: many(wordToDeck),
}))

export const wordEncountersRelations = relations(wordEncounters, ({ one }) => ({
  word: one(userDictionary, { fields: [wordEncounters.wordId], references: [userDictionary.id] }),
  book: one(books, { fields: [wordEncounters.bookId], references: [books.id] }),
}))

export const readingProgressRelations = relations(readingProgress, ({ one }) => ({
  book: one(books, { fields: [readingProgress.bookId], references: [books.id] }),
  user: one(users, { fields: [readingProgress.userId], references: [users.id] }),
}))

export const booksRelations = relations(books, ({ one, many }) => ({
  user: one(users, { fields: [books.userId], references: [users.id] }),
  progresses: many(readingProgress),
  stats: one(bookStats, { fields: [books.id], references: [bookStats.bookId] }),
  pages: many(bookPages),
  mangaPages: many(mangaPages),
  bookLlmCache: many(bookLlmCache),
  bookTtsCache: many(bookTtsCache),
  highlights: many(highlights),
}))

export const llmCacheRelations = relations(llmCache, ({ many }) => ({
  bookLlmCache: many(bookLlmCache),
}))

export const bookLlmCacheRelations = relations(bookLlmCache, ({ one }) => ({
  book: one(books, { fields: [bookLlmCache.bookId], references: [books.id] }),
  llmCache: one(llmCache, { fields: [bookLlmCache.sentenceHash], references: [llmCache.sentenceHash] }),
}))

export const ttsCacheRelations = relations(ttsCache, ({ many }) => ({
  bookTtsCache: many(bookTtsCache),
}))

export const bookTtsCacheRelations = relations(bookTtsCache, ({ one }) => ({
  book: one(books, { fields: [bookTtsCache.bookId], references: [books.id] }),
  ttsCache: one(ttsCache, { fields: [bookTtsCache.textHash], references: [ttsCache.textHash] }),
}))

export const mangaPagesRelations = relations(mangaPages, ({ one }) => ({
  book: one(books, { fields: [mangaPages.bookId], references: [books.id] }),
}))

export const bookStatsRelations = relations(bookStats, ({ one }) => ({
  book: one(books, { fields: [bookStats.bookId], references: [books.id] }),
}))

export const bookPagesRelations = relations(bookPages, ({ one }) => ({
  book: one(books, { fields: [bookPages.bookId], references: [books.id] }),
}))

export const userDictionaryRelations = relations(userDictionary, ({ one, many }) => ({
  user: one(users, { fields: [userDictionary.userId], references: [users.id] }),
  wordToDecks: many(wordToDeck),
  encounters: many(wordEncounters),
}))

export const wordToDeckRelations = relations(wordToDeck, ({ one }) => ({
  word: one(userDictionary, { fields: [wordToDeck.wordId], references: [userDictionary.id] }),
  deck: one(dictDecks, { fields: [wordToDeck.deckId], references: [dictDecks.id] }),
}))

export const dailyActivityRelations = relations(dailyActivity, ({ one }) => ({
  user: one(users, { fields: [dailyActivity.userId], references: [users.id] }),
}))

export const userEventsRelations = relations(userEvents, ({ one }) => ({
  user: one(users, { fields: [userEvents.userId], references: [users.id] }),
}))

export const highlightsRelations = relations(highlights, ({ one }) => ({
  user: one(users, { fields: [highlights.userId], references: [users.id] }),
  book: one(books, { fields: [highlights.bookId], references: [books.id] }),
}))

export const customPromptsRelations = relations(customPrompts, ({ one }) => ({
  user: one(users, { fields: [customPrompts.userId], references: [users.id] }),
}))

export const userQuizProgress = sqliteTable('user_quiz_progress', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  language: text('language').notNull(),
  levelValue: text('levelValue').notNull(),
  bestScore: integer('bestScore').notNull().default(0),
  stars: integer('stars').notNull().default(0),
  unlocked: integer('unlocked', { mode: 'boolean' }).notNull().default(sql`0`),
  updatedAt: text('updatedAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  unique('user_quiz_progress_user_lang_level_unique').on(t.userId, t.language, t.levelValue),
])

export const userQuizProgressRelations = relations(userQuizProgress, ({ one }) => ({
  user: one(users, { fields: [userQuizProgress.userId], references: [users.id] }),
}))

export const learningRecords = sqliteTable('learning_records', {
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  plugin: text('plugin').notNull(),
  targetLanguage: text('targetLanguage').notNull(),
  revision: integer('revision').notNull(),
  data: text('data').notNull(),
}, t => [primaryKey({ columns: [t.userId, t.plugin, t.targetLanguage] })])

export const userPlugins = sqliteTable('user_plugins', {
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  pluginId: text('pluginId').notNull(),
  manifestUrl: text('manifestUrl').notNull(),
  settings: text('settings'),
  isEnabled: integer('isEnabled', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  primaryKey({ columns: [t.userId, t.pluginId] }),
])

export const userPluginsRelations = relations(userPlugins, ({ one }) => ({
  user: one(users, { fields: [userPlugins.userId], references: [users.id] }),
}))

export const catalogPlugins = sqliteTable('catalog_plugins', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  version: text('version').notNull(),
  description: text('description'),
  icon: text('icon'),
  author: text('author'),
  /** Ссылка на исходный код плагина (из manifest.json, для модерации) */
  sourceUrl: text('sourceUrl'),
  /** URL, по которому клиент запрашивает manifest.json (и remoteEntry.js относительно него) */
  manifestUrl: text('manifestUrl').notNull(),
  uploadedBy: integer('uploadedBy').references(() => users.id, { onDelete: 'set null' }),
  /** Статус модерации: pending | approved | rejected */
  status: text('status').notNull().default('pending'),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updatedAt').notNull().default(sql`(datetime('now'))`),
})

export const catalogPluginsRelations = relations(catalogPlugins, ({ one }) => ({
  uploader: one(users, { fields: [catalogPlugins.uploadedBy], references: [users.id] }),
}))

/**
 * Immutable releases for a catalog plugin. `catalog_plugins` remains the
 * current catalog projection; keeping release rows lets installed clients
 * continue loading their pinned version while a newer release is reviewed.
 */
export const catalogPluginVersions = sqliteTable('catalog_plugin_versions', {
  pluginId: text('pluginId').notNull(),
  version: text('version').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  icon: text('icon'),
  author: text('author'),
  sourceUrl: text('sourceUrl'),
  manifestUrl: text('manifestUrl').notNull(),
  uploadedBy: integer('uploadedBy').references(() => users.id, { onDelete: 'set null' }),
  status: text('status').notNull().default('pending'),
  createdAt: text('createdAt').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updatedAt').notNull().default(sql`(datetime('now'))`),
}, t => [
  primaryKey({ columns: [t.pluginId, t.version] }),
  index('catalog_plugin_versions_status_idx').on(t.status),
  index('catalog_plugin_versions_uploader_idx').on(t.uploadedBy),
])

export const catalogPluginVersionsRelations = relations(catalogPluginVersions, ({ one }) => ({
  uploader: one(users, { fields: [catalogPluginVersions.uploadedBy], references: [users.id] }),
}))

export const idempotencyKeys = sqliteTable('idempotency_keys', {
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  method: text('method').notNull(),
  path: text('path').notNull(),
  responseJson: text('response_json').notNull(),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
}, table => [
  primaryKey({ columns: [table.userId, table.key, table.method, table.path] }),
  index('idx_idempotency_keys_created_at').on(table.createdAt),
])

export const aiMetrics = sqliteTable('ai_metrics', {
  date: text('date').notNull(),
  provider: text('provider').notNull(),
  kind: text('kind').notNull(),
  model: text('model').notNull(),
  calls: integer('calls').notNull().default(0),
  errors: integer('errors').notNull().default(0),
  latencyMs: integer('latency_ms').notNull().default(0),
  hits: integer('hits').notNull().default(0),
  misses: integer('misses').notNull().default(0),
  lastOk: text('last_ok'),
  lastError: text('last_error'),
}, t => [primaryKey({ columns: [t.date, t.provider, t.kind, t.model] })])

export const adminAudit = sqliteTable('admin_audit', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  actorId: integer('actor_id').notNull(),
  actor: text('actor').notNull(),
  entity: text('entity').notNull(),
  target: text('target').notNull(),
  action: text('action').notNull(),
  changes: text('changes', { mode: 'json' }).notNull().$type<Array<{ field: string, before: string | null, after: string | null }>>(),
  reason: text('reason'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
}, t => [index('admin_audit_target_idx').on(t.entity, t.target, t.id)])

export const mangaImports = sqliteTable('manga_imports', {
  id: text('id').primaryKey(),
  userId: integer('userId').notNull(),
  filename: text('filename').notNull(),
  size: integer('size').notNull(),
  received: integer('received').notNull().default(0),
  state: text('state').notNull().default('upload'),
  updated: integer('updated').notNull(),
  attempts: integer('attempts').notNull().default(0),
  total: integer('total').notNull().default(0),
  cover: text('cover'),
  pages: text('pages', { mode: 'json' }).$type<{ pageNum: number, imageUrl: string, imageWidth: number, imageHeight: number, imageBytes: number }[]>().notNull().default(sql`'[]'`),
  bookId: integer('bookId'),
})

export const importDiagnostics = sqliteTable('import_diagnostics', {
  kind: text('kind').$type<ImportKind>().notNull().default('manga'),
  format: text('format'),
  writes: integer('writes'),
  writeErrors: integer('writeErrors'),
  id: text('id').primaryKey(),
  storage: text('storage').notNull(),
  stage: text('stage').$type<ImportStage>().notNull(),
  error: text('error'),
  errorStage: text('errorStage'),
  started: integer('started'),
  updated: integer('updated').notNull(),
  size: integer('size'),
  received: integer('received'),
  attempt: integer('attempt'),
  saved: integer('saved'),
  total: integer('total'),
  uploaded: integer('uploaded'),
  queuedAt: integer('queuedAt'),
  workerStarted: integer('workerStarted'),
  parseMs: integer('parseMs'),
  coverMs: integer('coverMs'),
  pagesMs: integer('pagesMs'),
  writeMaxMs: integer('writeMaxMs'),
  slowPage: integer('slowPage'),
  writeMeanMs: integer('writeMeanMs'),
  decodeMaxMs: integer('decodeMaxMs'),
  dbMs: integer('dbMs'),
  bookId: integer('bookId'),
}, table => [
  index('import_diagnostics_updated').on(table.updated),
  index('import_diagnostics_kind_updated').on(table.kind, table.updated),
])
