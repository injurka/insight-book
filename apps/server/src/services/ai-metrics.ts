import type { DatabaseExecutor } from '../db'
import type { LlmConfig } from '../types'
import { sql } from 'drizzle-orm'
import { aiMetrics as metrics } from '../db/schema'
import { logger } from '../utils/logger'

let database: DatabaseExecutor | undefined
const pending = new Set<Promise<void>>()

export function configureAiMetrics(connection?: DatabaseExecutor) {
  database = connection
}

export async function flushAiMetrics() {
  await Promise.allSettled([...pending])
}

type Channel = 'tts' | 'stt' | 'ocr' | 'llm'
export function providerName(config: LlmConfig, kind: Channel) {
  if (config.isCustom)
    return 'custom'

  try {
    return new URL((kind === 'llm' ? config.url : config[`${kind}Url`]) || config.url).hostname
  }
  catch {
    return 'unknown'
  }
}

function record(...args: Parameters<typeof persist>) {
  const operation: Promise<void> = persist(...args).finally(() => {
    pending.delete(operation)
  })
  pending.add(operation)

  return operation
}

async function persist(key: { provider: string, kind: string, model: string }, sample: { failed?: boolean, elapsed?: number, hits?: number, misses?: number }) {
  if (!database)
    return

  const now = new Date().toISOString()
  const values = {
    ...key,
    date: now.slice(0, 10),
    calls: Number(sample.elapsed !== undefined),
    errors: Number(!!sample.failed),
    latencyMs: Math.round(sample.elapsed ?? 0),
    hits: sample.hits ?? 0,
    misses: sample.misses ?? 0,
    lastOk: sample.failed === false ? now : null,
    lastError: sample.failed ? now : null,
  }

  try {
    await database.insert(metrics).values(values).onConflictDoUpdate({
      target: [metrics.date, metrics.provider, metrics.kind, metrics.model],
      set: {
        calls: sql`${metrics.calls} + ${values.calls}`,
        errors: sql`${metrics.errors} + ${values.errors}`,
        latencyMs: sql`${metrics.latencyMs} + ${values.latencyMs}`,
        hits: sql`${metrics.hits} + ${values.hits}`,
        misses: sql`${metrics.misses} + ${values.misses}`,
        ...(values.lastOk ? { lastOk: now } : {}),
        ...(values.lastError ? { lastError: now } : {}),
      },
    })
  }
  catch (error) {
    logger.warn(error, 'AI metrics unavailable')
  }
}

export function recordCache(kind: 'analyze_sentence' | 'analyze_batch' | 'tts_generation', hits: number, misses: number) {
  return record({ kind, provider: 'cache', model: '' }, { hits, misses })
}

export async function measureProvider<T>(
  config: LlmConfig,
  kind: Channel,
  model: string,
  operation: () => Promise<T>,
) {
  const start = performance.now()
  let failed = true

  try {
    const result = await operation()
    failed = result instanceof Response && !result.ok

    return result
  }
  finally {
    void record({ provider: providerName(config, kind), kind, model }, { failed, elapsed: performance.now() - start })
  }
}
