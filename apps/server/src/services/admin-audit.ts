import type { AuditRow } from '@injurka/insight-book-contracts'
import type { DatabaseExecutor } from '../db'
import { and, count, desc, eq } from 'drizzle-orm'
import { db } from '../db'
import { adminAudit, users } from '../db/schema'

type Entity = 'user' | 'tier' | 'book' | 'plugin' | 'events' | 'analysis'
type Snapshot = Record<string, unknown>
const fields: Record<Entity, string[]> = {
  user: ['username', 'role', 'subscriptionTier', 'bookLimit', 'tokenLimit', 'passwordChanged', 'emailChanged'],
  tier: ['sortOrder', 'icon', 'price', 'dailyTokenLimit', 'dailyBookLimit', 'isPopular', 'gradient', 'accentColor', ...['badge', 'name', 'description', 'features'].flatMap(field => ['En', 'Ru', 'Zh'].map(lang => field + lang))],
  book: ['publicStatus', 'title'],
  plugin: ['status', 'version'],
  events: ['deletedCount', 'retentionDays'],
  analysis: ['revision'],
}

export function auditChanges(entity: Entity, before: Snapshot, after: Snapshot) {
  function format(value: unknown) {
    if (value == null)
      return null

    return typeof value === 'string' ? value : JSON.stringify(value)
  }

  return fields[entity].flatMap((field) => {
    const from = format(before[field])
    const to = format(after[field])

    return from === to ? [] : [{ field, before: from, after: to }]
  })
}

export async function audit(
  tx: DatabaseExecutor,
  actorId: number,
  entity: Entity,
  target: string | number,
  action: string,
  before: Snapshot,
  after: Snapshot,
  reason?: string,
) {
  const actor = await tx.query.users.findFirst({ columns: { username: true }, where: eq(users.id, actorId) })
  await tx.insert(adminAudit).values({
    actorId,
    actor: actor?.username ?? String(actorId),
    entity,
    target: String(target),
    action,
    changes: auditChanges(entity, before, after),
    reason: reason?.trim() || null,
  })
}

export async function auditPage(page: number, entity?: string, target?: string): Promise<{ data: AuditRow[], total: number }> {
  const where = and(entity ? eq(adminAudit.entity, entity) : undefined, target ? eq(adminAudit.target, target) : undefined)
  const [data, [total]] = await Promise.all([
    db.select().from(adminAudit).where(where).orderBy(desc(adminAudit.id)).limit(25).offset((page - 1) * 25),
    db.select({ value: count() }).from(adminAudit).where(where),
  ])

  return { data, total: total.value }
}
