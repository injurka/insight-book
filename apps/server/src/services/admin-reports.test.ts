import { AiReportSchema, RetentionReportSchema } from '@injurka/insight-book-contracts'
import { describe, expect, it } from 'bun:test'
import { computeAiReport } from './admin-ai-report'
import { auditChanges } from './admin-audit'
import { computeRetention } from './admin-retention'
import { compareManifest } from './admin-review'
import { providerName } from './ai-metrics'

describe('admin reports', () => {
  it('uses mature UTC cohorts with distinct returns and ordered paths', () => {
    const users = [1, 2, 3, 4].map((id, i) => ({ id, createdAt: `${['2026-10-01', '2026-10-01', '2026-10-25', '2026-10-31'][i]}T00:00:00Z` }))
    const events = [
      { userId: 1, event: 'book_opened', createdAt: '2026-10-01T00:04:00Z' },
      { userId: 2, event: 'word_saved_to_dict', createdAt: '2026-10-01T00:06:00Z' },
      { userId: 2, event: 'book_opened', createdAt: '2026-10-01T00:10:00Z' },
      { userId: 1, event: 'word_saved_to_dict', createdAt: '2026-10-01T00:12:00Z' },
      { userId: 1, event: 'srs_training_started', createdAt: '2026-10-01T00:13:00Z' },
      { userId: 1, event: 'srs_training_finished', createdAt: '2026-10-01T00:17:00Z' },
      { userId: 2, event: 'srs_training_started', createdAt: '2026-10-02T03:00:00Z' },
      { userId: 2, event: 'login_success', createdAt: '2026-10-02T03:03:00Z' },
      { userId: 1, event: 'login_success', createdAt: '2026-10-08T03:00:00Z' },
      { userId: 1, event: 'login_success', createdAt: '2026-10-31T23:59:59Z' },
      { userId: 4, event: 'login_success', createdAt: '2026-11-01T00:00:00Z' },
    ]
    const result = RetentionReportSchema.parse(computeRetention(
      users,
      events,
      '2026-10-01',
      '2026-11-01',
    ))
    expect(result.weeks.map(r => r.label)).toEqual(['2026-10-26', '2026-10-19', '2026-09-28'])
    expect(result.overall.days.map(d => [d.eligible, d.returned])).toEqual([[3, 1], [2, 1], [2, 1]])
    expect(result.activation.map(r => r.medianMinutes)).toEqual([7, 9])
    expect(result.features[0].size).toBe(1)
    expect(result.features[1].size).toBe(3)
    expect(result.losses.map(r => [r.entered, r.lost])).toEqual([[3, 1], [2, 1], [1, 0]])
  })

  it('separates periods from month totals, discloses missing prices and estimates savings per operation', () => {
    const row = {
      id: 1,
      userId: 2,
      date: '2026-02-14',
      provider: 'one',
      action: 'analyze_sentence',
      model: 'priced',
      inputTokens: 1000000,
      outputTokens: 0,
      audioInputSeconds: 0,
      audioOutputSeconds: 0,
      calls: 2,
      username: 'reader',
    }
    const sample = {
      date: row.date,
      kind: 'llm',
      model: 'priced',
      provider: 'one',
      calls: 3,
      errors: 1,
      hits: 0,
      misses: 0,
      latencyMs: 1200,
      lastOk: null,
      lastError: null,
    }
    const result = AiReportSchema.parse(computeAiReport(
      '2026-02-14',
      7,
      [row, { ...row, date: '2026-02-01' }, { ...row, model: 'other', provider: 'two' }],
      [sample, {
        ...sample,
        kind: row.action,
        provider: 'cache',
        hits: 4,
        misses: 1,
        calls: 0,
        errors: 0,
      }],
      { priced: { input: 3, output: 4 } },
      [new Set(['2026-02-14', '2026-02-13']), new Set(['2026-01-31'])],
    ))
    expect(result).toMatchObject({
      cost: 3,
      monthCost: 6,
      forecast: 12,
      activeUsers: 1,
      unpriced: ['other'],
    })
    expect(result.trend).toHaveLength(7)
    expect(result.trend.at(-1)).toMatchObject({ active: 1, cost: 3, errors: 1 })
    expect(result.performance).toHaveLength(1)
    expect(result.cache[0].saved).toBe(6)
    expect(result.providers.map(p => p.cost)).toEqual([3, 0])
    expect(result.users[0].userId).toBe(2)
  })

  it('does not expose endpoints, credentials, email or password hashes in reports', () => {
    const config = { url: 'https://test:secret@api.example.test/private?key=x', ttsUrl: 'https://voice.example.test/v1' }
    expect(providerName(config, 'llm')).toBe('api.example.test')
    expect(providerName(config, 'tts')).toBe('voice.example.test')
    expect(providerName({ ...config, isCustom: true }, 'llm')).toBe('custom')
    const result = auditChanges('user', { role: 'user', tokenLimit: 10, email: 'old', passwordHash: 'first' }, { role: 'admin', tokenLimit: 100, email: 'new', passwordHash: 'second' })
    expect(result).toEqual([{ field: 'role', before: 'user', after: 'admin' }, { field: 'tokenLimit', before: '10', after: '100' }])
  })
  it('compares added and removed manifest fields and declared permissions', () => {
    const result = compareManifest({ name: 'x', permissions: ['read'], old: 1 }, { name: 'x', permissions: { read: true, write: true, unused: false }, entryUrl: 'main.js' })
    expect(result.previousPermissions).toEqual(['read'])
    expect(result.permissions).toEqual(['read', 'write'])
    expect(result.fields.map(f => f.key)).toEqual(['entryUrl', 'old', 'permissions'])
    expect(result.fields[1].after).toBeNull()
  })
})
