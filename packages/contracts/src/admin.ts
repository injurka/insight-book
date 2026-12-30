import { z } from 'zod'
import { SubscriptionTierIdSchema } from './subscription'

export const UserLifecycleSegmentSchema = z.enum(['active', 'cooling', 'inactive', 'never_activated'])
export const AdminUserSortBySchema = z.enum(['createdAt', 'lastActiveAt', 'activeSeconds', 'pagesRead', 'usedTokens'])
export const SortDirectionSchema = z.enum(['asc', 'desc'])
export const ProductEventCategorySchema = z.enum(['auth', 'library', 'reader', 'ai', 'learning'])
export const EventMetaRecordSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))

export const AdminUserSchema = z.object({
  id: z.number(),
  username: z.string(),
  role: z.string(),
})

export const AdminMeResponseSchema = z.object({
  user: AdminUserSchema.nullable().default(null),
  mode: z.string().optional(),
})

export const AdminLoginResponseSchema = z.object({
  token: z.string().optional(),
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  expiresIn: z.number().positive().optional(),
  user: AdminUserSchema,
}).refine(v => !!v.token || !!v.accessToken, 'Missing access token')

export const AdminUserRowSchema = z.object({
  id: z.number(),
  username: z.string(),
  role: z.string(),
  email: z.string().nullable().default(null),
  subscriptionTier: SubscriptionTierIdSchema.catch('free'),
  tokenLimit: z.number().nullable().default(null),
  bookLimit: z.number().nullable().default(null),
  usedTokens: z.number().default(0),
  createdAt: z.string(),
  avatarUrl: z.string().nullable().default(null),
  lastActiveAt: z.string().nullable().default(null),
  segment: UserLifecycleSegmentSchema.catch('never_activated'),
  totalActiveSeconds: z.number().default(0),
  totalReadingSeconds: z.number().default(0),
  booksCount: z.number().default(0),
  wordsCount: z.number().default(0),
  pagesRead: z.number().default(0),
  activeDays: z.number().default(0),
})

export const AdminUserDetailSchema = z.object({
  id: z.number(),
  username: z.string(),
  role: z.string(),
  email: z.string().nullable().default(null),
  subscriptionTier: SubscriptionTierIdSchema.catch('free'),
  tokenLimit: z.number().nullable().default(null),
  bookLimit: z.number().nullable().default(null),
  usedTokens: z.number().default(0),
  usedBooks: z.number().default(0),
  createdAt: z.string(),
  avatarUrl: z.string().nullable().default(null),
  lastActiveAt: z.string().nullable().optional(),
})

export const FunnelStepKeySchema = z.enum([
  'registered',
  'added_book',
  'read_pages',
  'used_ai_or_dict',
  'trained_srs',
  'retained',
])

export const FunnelStepMetricSchema = z.object({
  key: FunnelStepKeySchema,
  label: z.string(),
  description: z.string(),
  count: z.number(),
  percentOfTotal: z.number(),
  conversionFromPrev: z.number(),
})

export const AnalyticsSegmentsSummarySchema = z.object({
  active: z.number(),
  cooling: z.number(),
  inactive: z.number(),
  neverActivated: z.number(),
})

export const AnalyticsDailyPointSchema = z.object({
  date: z.string(),
  activeUsers: z.number(),
  newUsers: z.number(),
  activeSeconds: z.number(),
  readingSeconds: z.number(),
  srsSeconds: z.number(),
  pagesRead: z.number(),
  wordsAdded: z.number(),
  wordsReviewed: z.number(),
})

export const FeatureAdoptionItemSchema = z.object({
  key: z.enum(['reader', 'ai', 'dictionary', 'srs', 'highlights', 'quizzes', 'plugins', 'push']),
  label: z.string(),
  usersCount: z.number(),
  percentOfTotal: z.number(),
})

export const TopEngagedUserSchema = z.object({
  id: z.number(),
  username: z.string(),
  avatarUrl: z.string().nullable().default(null),
  subscriptionTier: SubscriptionTierIdSchema.catch('free'),
  segment: UserLifecycleSegmentSchema,
  lastActiveAt: z.string().nullable().default(null),
  activeSeconds: z.number(),
  readingSeconds: z.number(),
  srsSeconds: z.number(),
  pagesRead: z.number(),
  wordsAdded: z.number(),
  wordsReviewed: z.number(),
  booksCount: z.number(),
  llmCost: z.number(),
})

export const AdminAnalyticsOverviewSchema = z.object({
  periodDays: z.number(),
  summary: z.object({
    totalUsers: z.number(),
    dau: z.number(),
    wau: z.number(),
    mau: z.number(),
    activeSharePercent: z.number(),
    totalActiveSecondsPeriod: z.number(),
    totalReadingSecondsPeriod: z.number(),
    avgDailyActiveSecondsPerActiveUser: z.number(),
    totalPagesReadPeriod: z.number(),
    totalWordsAddedPeriod: z.number(),
    totalWordsReviewedPeriod: z.number(),
    totalLlmCostPeriod: z.number(),
  }),
  segments: AnalyticsSegmentsSummarySchema,
  funnel: z.array(FunnelStepMetricSchema),
  dailyTrend: z.array(AnalyticsDailyPointSchema),
  featureAdoption: z.array(FeatureAdoptionItemSchema),
  topUsers: z.array(TopEngagedUserSchema),
})

export const UserHeatmapDaySchema = z.object({
  date: z.string(),
  count: z.number(),
  activeSeconds: z.number(),
  readingSeconds: z.number(),
  srsSeconds: z.number(),
  pagesRead: z.number(),
  wordsAdded: z.number(),
  wordsReviewed: z.number(),
})

export const UserRecentBookSchema = z.object({
  bookId: z.number(),
  title: z.string(),
  language: z.string(),
  currentPage: z.number(),
  totalPages: z.number(),
  status: z.string(),
  updatedAt: z.string(),
  isPublic: z.boolean().default(false),
  readingSeconds: z.number().default(0),
  wordsCount: z.number().default(0),
  highlightsCount: z.number().default(0),
})

export const UserLlmActionUsageSchema = z.object({
  action: z.string(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  cost: z.number(),
})

export const UserLlmModelUsageSchema = z.object({
  model: z.string(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  cost: z.number(),
})

export const UserLlmPeriodBreakdownSchema = z.object({
  totalCost: z.number(),
  totalInputTokens: z.number(),
  totalOutputTokens: z.number(),
  byAction: z.array(UserLlmActionUsageSchema),
  byModel: z.array(UserLlmModelUsageSchema),
})

export const UserLanguageStatSchema = z.object({
  language: z.string(),
  booksCount: z.number(),
  wordsCount: z.number(),
  learnedWords: z.number(),
})

export const UserInstalledPluginSchema = z.object({
  pluginId: z.string(),
  name: z.string(),
  icon: z.string().nullable().default(null),
  isEnabled: z.boolean(),
})

export const UserLearningProfileSchema = z.object({
  avgActiveDaySeconds: z.number().default(0),
  hasCustomLlm: z.boolean().default(false),
  pwaInstalled: z.boolean().default(false),
  languages: z.array(UserLanguageStatSchema).default([]),
  plugins: z.array(UserInstalledPluginSchema).default([]),
})

export const UserFunnelStepStatusSchema = z.object({
  key: FunnelStepKeySchema,
  label: z.string(),
  completed: z.boolean(),
})

export const AdminUserDetailedAnalyticsSchema = z.object({
  userId: z.number(),
  segment: UserLifecycleSegmentSchema,
  lastActiveAt: z.string().nullable().default(null),
  activeDaysTotal: z.number(),
  activeDaysLast30: z.number(),
  currentStreak: z.number(),
  longestStreak: z.number(),
  time: z.object({
    totalActiveSeconds: z.number(),
    totalReadingSeconds: z.number(),
    totalSrsSeconds: z.number(),
    last7DaysSeconds: z.number(),
    last30DaysSeconds: z.number(),
  }),
  totals: z.object({
    booksCount: z.number(),
    pagesRead: z.number(),
    totalWords: z.number(),
    learnedWords: z.number(),
    wordsReviewed: z.number(),
    highlightsCount: z.number(),
    quizzesCompleted: z.number(),
    pluginsCount: z.number(),
    pushEnabled: z.boolean(),
  }),
  profile: UserLearningProfileSchema.optional(),
  funnelSteps: z.array(UserFunnelStepStatusSchema),
  heatmap: z.array(UserHeatmapDaySchema),
  recentBooks: z.array(UserRecentBookSchema),
  llm: z.object({
    totalCost: z.number(),
    totalInputTokens: z.number(),
    totalOutputTokens: z.number(),
    byAction: z.array(UserLlmActionUsageSchema),
    byModel: z.array(UserLlmModelUsageSchema).default([]),
    periods: z.object({
      '7d': UserLlmPeriodBreakdownSchema,
      '30d': UserLlmPeriodBreakdownSchema,
      'all': UserLlmPeriodBreakdownSchema,
    }).optional(),
  }),
})

export const ProductEventCatalogItemSchema = z.object({
  name: z.string(),
  category: ProductEventCategorySchema,
  label: z.string(),
})

export const ProductEventBreakdownItemSchema = z.object({
  event: z.string(),
  category: ProductEventCategorySchema,
  label: z.string(),
  totalCount: z.number(),
  uniqueUsers: z.number(),
  percentOfUsers: z.number(),
})

export const ProductEventCategorySummarySchema = z.object({
  category: ProductEventCategorySchema,
  label: z.string(),
  totalCount: z.number(),
  uniqueUsers: z.number(),
})

export const ProductEventFeedItemSchema = z.object({
  id: z.number(),
  userId: z.number(),
  username: z.string(),
  avatarUrl: z.string().nullable().default(null),
  event: z.string(),
  category: ProductEventCategorySchema,
  label: z.string(),
  meta: EventMetaRecordSchema.nullable().default(null),
  createdAt: z.string(),
})

export const CustomFunnelStepResultSchema = z.object({
  stepIndex: z.number(),
  event: z.string(),
  label: z.string(),
  usersCount: z.number(),
  percentOfFirst: z.number(),
  conversionFromPrev: z.number(),
  medianMinutesFromPrev: z.number().nullable().default(null),
})

export const AdminEventsOverviewSchema = z.object({
  periodDays: z.number(),
  retentionDays: z.number(),
  totalStoredEvents: z.number(),
  totalPeriodEvents: z.number(),
  activeEventUsersPeriod: z.number(),
  catalog: z.array(ProductEventCatalogItemSchema),
  byCategory: z.array(ProductEventCategorySummarySchema),
  topEvents: z.array(ProductEventBreakdownItemSchema),
})

export const AdminEventStreamResponseSchema = z.object({
  data: z.array(ProductEventFeedItemSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
})

export const AdminUserEventsResponseSchema = AdminEventStreamResponseSchema.extend({
  topEvents: z.array(z.object({
    event: z.string(),
    category: ProductEventCategorySchema,
    label: z.string(),
    count: z.number(),
  })),
  categoryCounts: z.record(z.string(), z.number()).default({}),
})

export const AdminCustomFunnelResponseSchema = z.object({
  periodDays: z.number(),
  steps: z.array(CustomFunnelStepResultSchema),
})

export const AdminEventsCleanupResultSchema = z.object({
  deletedCount: z.number(),
  retentionDays: z.number(),
  cutoffIso: z.string(),
})

export const DashboardStatsSchema = z.object({
  totalUsers: z.number(),
  totalBooks: z.number(),
  pendingPlugins: z.number(),
  pendingBooks: z.number(),
})

export const AdminBookAuthorRefSchema = z.object({
  id: z.number(),
  username: z.string(),
}).nullable().default(null)

export const PendingBookSchema = z.object({
  id: z.number(),
  title: z.string(),
  author: z.string().nullable().default(null),
  language: z.string(),
  createdAt: z.string(),
  user: AdminBookAuthorRefSchema,
})

export const PublicBookSchema = z.object({
  id: z.number(),
  title: z.string(),
  author: z.string().nullable().default(null),
  language: z.string(),
  type: z.string(),
  totalPages: z.number(),
  coverUrl: z.string().nullable().default(null),
  createdAt: z.string(),
  user: AdminBookAuthorRefSchema,
})

export function createPaginatedResponseSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    data: z.array(itemSchema),
    total: z.number(),
    page: z.number(),
    limit: z.number(),
  })
}

export const AdminSuccessResponseSchema = z.object({
  success: z.boolean(),
})

export const AdminUserMutationResponseSchema = z.object({
  success: z.boolean(),
  user: z.record(z.string(), z.unknown()).nullable(),
})

export const AdminCreateUserRequestSchema = z.object({
  username: z.string().min(2).max(100),
  password: z.string().min(6).max(256),
  role: z.enum(['user', 'admin']).optional(),
  email: z.string().email().nullable().optional(),
  subscriptionTier: SubscriptionTierIdSchema.max(64).optional(),
  tokenLimit: z.number().int().nullable().optional(),
  bookLimit: z.number().int().nullable().optional(),
})

export const AdminSetModerationStatusRequestSchema = z.object({
  status: z.enum(['approved', 'rejected']),
})

export interface PaginatedResponse<T> {
  data: T[]
  total: number
  page: number
  limit: number
}

export type UserLifecycleSegment = z.infer<typeof UserLifecycleSegmentSchema>
export type AdminUserSortBy = z.infer<typeof AdminUserSortBySchema>
export type SortDirection = z.infer<typeof SortDirectionSchema>
export type AdminUser = z.infer<typeof AdminUserSchema>
export type AdminMeResponse = z.infer<typeof AdminMeResponseSchema>
export type AdminLoginResponse = z.infer<typeof AdminLoginResponseSchema>
export type UserRow = z.infer<typeof AdminUserRowSchema>
export type UserDetail = z.infer<typeof AdminUserDetailSchema>
export type FunnelStepMetric = z.infer<typeof FunnelStepMetricSchema>
export type AnalyticsSegmentsSummary = z.infer<typeof AnalyticsSegmentsSummarySchema>
export type AnalyticsDailyPoint = z.infer<typeof AnalyticsDailyPointSchema>
export type FeatureAdoptionItem = z.infer<typeof FeatureAdoptionItemSchema>
export type TopEngagedUser = z.infer<typeof TopEngagedUserSchema>
export type AdminAnalyticsOverview = z.infer<typeof AdminAnalyticsOverviewSchema>
export type UserHeatmapDay = z.infer<typeof UserHeatmapDaySchema>
export type UserRecentBook = z.infer<typeof UserRecentBookSchema>
export type UserLlmActionUsage = z.infer<typeof UserLlmActionUsageSchema>
export type UserLlmModelUsage = z.infer<typeof UserLlmModelUsageSchema>
export type UserLlmPeriodBreakdown = z.infer<typeof UserLlmPeriodBreakdownSchema>
export type UserLanguageStat = z.infer<typeof UserLanguageStatSchema>
export type UserInstalledPlugin = z.infer<typeof UserInstalledPluginSchema>
export type UserLearningProfile = z.infer<typeof UserLearningProfileSchema>
export type UserFunnelStepStatus = z.infer<typeof UserFunnelStepStatusSchema>
export type AdminUserDetailedAnalytics = z.infer<typeof AdminUserDetailedAnalyticsSchema>
export type ProductEventCatalogItem = z.infer<typeof ProductEventCatalogItemSchema>
export type ProductEventBreakdownItem = z.infer<typeof ProductEventBreakdownItemSchema>
export type ProductEventCategorySummary = z.infer<typeof ProductEventCategorySummarySchema>
export type ProductEventFeedItem = z.infer<typeof ProductEventFeedItemSchema>
export type CustomFunnelStepResult = z.infer<typeof CustomFunnelStepResultSchema>
export type AdminEventsOverview = z.infer<typeof AdminEventsOverviewSchema>
export type AdminEventStreamResponse = z.infer<typeof AdminEventStreamResponseSchema>
export type AdminUserEventsResponse = z.infer<typeof AdminUserEventsResponseSchema>
export type AdminCustomFunnelResponse = z.infer<typeof AdminCustomFunnelResponseSchema>
export type AdminEventsCleanupResult = z.infer<typeof AdminEventsCleanupResultSchema>
export type DashboardStats = z.infer<typeof DashboardStatsSchema>
export type PendingBook = z.infer<typeof PendingBookSchema>
export type PublicBook = z.infer<typeof PublicBookSchema>
