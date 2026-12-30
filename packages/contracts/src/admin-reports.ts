import { z } from 'zod'

const n = z.number()
const s = z.string()
const costRow = z.object({ key: s, cost: n, tokens: n, userId: n.optional() })
const point = z.object({ date: s, cost: n, active: n, errors: n })
const provider = z.object({
  name: s,
  kind: s,
  model: s,
  calls: n,
  errors: n,
  latencyMs: n,
  lastOk: s.nullable(),
  lastError: s.nullable(),
})
export const AiReportSchema = z.object({
  since: s,
  today: s,
  measuredSince: s.nullable(),
  days: n,
  trend: z.array(point),
  cost: n,
  monthCost: n,
  forecast: n,
  activeUsers: n,
  unpriced: z.array(s),
  models: z.array(costRow),
  providers: z.array(costRow),
  actions: z.array(costRow),
  users: z.array(costRow),
  performance: z.array(provider),
  cache: z.array(z.object({ action: s, hits: n, misses: n, saved: n.nullable() })),
})
export type AiReport = z.infer<typeof AiReportSchema>

const retentionRow = z.object({ label: s, size: n, days: z.array(z.object({ day: n, eligible: n, returned: n })) })
export const RetentionReportSchema = z.object({
  since: s,
  until: s,
  weeks: z.array(retentionRow),
  features: z.array(retentionRow),
  overall: retentionRow,
  activation: z.array(z.object({ label: s, count: n, medianMinutes: n.nullable() })),
  losses: z.array(z.object({ label: s, entered: n, lost: n })),
})
export type RetentionReport = z.infer<typeof RetentionReportSchema>

export const AuditRowSchema = z.object({
  id: n,
  actorId: n,
  actor: s,
  entity: s,
  target: s,
  action: s,
  reason: s.nullable(),
  createdAt: s,
  changes: z.array(z.object({ field: s, before: s.nullable(), after: s.nullable() })),
})
export const AuditReportSchema = z.object({ data: z.array(AuditRowSchema), total: n })
export type AuditRow = z.infer<typeof AuditRowSchema>
const reviewRevision = z.int().nonnegative()
export const BookReviewSchema = z.object({
  revision: reviewRevision,
  title: s,
  author: s.nullable(),
  language: s,
  series: s.nullable(),
  seriesNumber: n.nullable(),
  description: z.record(s, s),
  difficulty: s,
  tags: z.array(s),
  publicStatus: z.enum(['pending', 'public']),
  type: s,
  totalPages: n,
  bytes: n.nullable(),
  coverUrl: s.nullable(),
  pages: z.array(z.object({ number: n, text: s, image: s.nullable() })),
})
export const BookReviewDecisionSchema = z.object({
  revision: reviewRevision,
  status: z.enum(['approved', 'rejected']),
  reason: z.string().max(500).optional(),
})
export type BookReviewDecision = z.infer<typeof BookReviewDecisionSchema>
export const PluginReviewSchema = z.object({
  previous: s.nullable(),
  permissions: z.array(s),
  previousPermissions: z.array(s),
  fields: z.array(z.object({ key: s, before: s.nullable(), after: s.nullable() })),
})
export const AttentionSchema = z.object({
  registrations: n,
  limitCount: n,
  limits: z.array(z.object({
    id: n,
    username: s,
    tokens: n,
    books: n,
    tokenLimit: n.nullable(),
    bookLimit: n.nullable(),
  })),
})
export const importKinds = ['book', 'manga', 'chapter', 'dictionary', 'plugin'] as const
export const importStages = [
  'upload',
  'queued',
  'queue',
  'archive',
  'parse',
  'cover',
  'pages',
  'database',
  'committed',
  'interrupted',
  'expired',
  'cleanup',
  'done',
  'failed',
] as const
export type ImportKind = typeof importKinds[number]
export type ImportStage = typeof importStages[number]

export const ImportDiagnosticSchema = z.object({
  kind: z.enum(importKinds),
  format: s.nullable(),
  writes: n.nullable(),
  writeErrors: n.nullable(),
  overlapsDump: z.boolean(),
  id: s,
  storage: s,
  stage: z.enum(importStages),
  error: s.nullable(),
  errorStage: s.nullable(),
  started: n.nullable(),
  updated: n,
  size: n.nullable(),
  received: n.nullable(),
  attempt: n.nullable(),
  saved: n.nullable(),
  total: n.nullable(),
  uploaded: n.nullable(),
  queuedAt: n.nullable(),
  workerStarted: n.nullable(),
  parseMs: n.nullable(),
  coverMs: n.nullable(),
  pagesMs: n.nullable(),
  writeMaxMs: n.nullable(),
  slowPage: n.nullable(),
  writeMeanMs: n.nullable(),
  decodeMaxMs: n.nullable(),
  dbMs: n.nullable(),
  bookId: n.nullable(),
})

export type ImportDiagnostic = z.infer<typeof ImportDiagnosticSchema>
export const ImportReportSchema = z.object({ data: z.array(ImportDiagnosticSchema), total: n })
export type ImportReport = z.infer<typeof ImportReportSchema>

export const SystemReportSchema = z.object({
  server: s,
  client: s,
  storage: s,
  dbBytes: n.nullable(),
  storageBytes: n.nullable(),
  s3Events: z.array(z.object({
    id: n,
    created: n,
    target: s,
    operation: s,
    jobId: s.nullable(),
    page: n.nullable(),
    bytes: n.nullable(),
    durationMs: n,
    status: n.nullable(),
    attempts: n.nullable(),
    retryDelayMs: n.nullable(),
    error: s.nullable(),
  })).default([]),
  sentry: s.nullable(),
  caches: z.array(z.object({ name: s, count: n })),
  providers: z.array(provider),
  jobs: z.array(z.object({ name: s, schedule: s, state: s, updated: s.nullable() })),
})
