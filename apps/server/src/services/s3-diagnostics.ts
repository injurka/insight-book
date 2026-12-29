import type { S3Client } from '@aws-sdk/client-s3'
import type { s3Events } from '../db/schema'
import { AsyncLocalStorage } from 'node:async_hooks'
import { logger } from '../utils/logger'

type Event = typeof s3Events.$inferInsert
interface Metadata {
  $metadata?: { attempts?: number, totalRetryDelay?: number, httpStatusCode?: number }
  ContentLength?: number
}

export const storageContext = new AsyncLocalStorage<{ jobId?: string, page?: number, backup?: boolean }>()
export const S3_RETENTION_MS = 7 * 86400_000
const SLOW_MS = 2000
let pending = 0

// Standalone storage tools need no database for normal operations. Bound
// outstanding diagnostics even when SQLite or the storage endpoint is down.
async function persist(event: Event) {
  if (pending >= 32)
    return

  pending++

  try {
    const { db } = await import('../db')
    const { s3Events } = await import('../db/schema')
    await db.insert(s3Events).values(event)
  }
  catch {
    logger.warn('[S3] Could not persist diagnostics')
  }
  finally {
    pending--
  }
}

function errorCode(error: unknown) {
  const name = error instanceof Error && 'code' in error ? error.code : error instanceof Error ? error.name : null

  return typeof name === 'string' && /^\w{1,48}$/.test(name) ? name : 'UNKNOWN'
}

/**
 * Initialize wraps the SDK retry middleware. GET measures time to response
 * headers; the caller owns the stream and may never consume the entire body.
 */
export function instrumentS3(client: S3Client, target: 'media' | 'dump') {
  client.middlewareStack.add((next, context) => async (args) => {
    const start = performance.now()
    const { jobId, page, backup } = storageContext.getStore() ?? {}
    const input = args.input as { Body?: unknown, ContentLength?: number }
    const operation = context.commandName?.replace(/Command$/, '') ?? 'unknown'
    const base = { target: backup && target === 'media' ? 'dump-source' : target, operation, jobId, page }
    const warning = setTimeout(() => logger.warn(base, '[S3] Still waiting after 10s'), 10_000)
    let response: Metadata | undefined
    let error: string | undefined

    try {
      const result = await next(args)
      response = result.output as Metadata

      return result
    }
    catch (cause) {
      response = cause as Metadata
      error = errorCode(cause)
      throw cause
    }
    finally {
      clearTimeout(warning)
      const metadata = response?.$metadata
      const event: Event = {
        ...base,
        created: Date.now(),
        bytes: input.ContentLength ?? (input.Body instanceof Uint8Array ? input.Body.byteLength : response?.ContentLength),
        durationMs: Math.round(performance.now() - start),
        status: metadata?.httpStatusCode,
        attempts: metadata?.attempts,
        retryDelayMs: metadata?.totalRetryDelay,
        error,
      }
      const unusual = error || event.durationMs >= SLOW_MS || (event.attempts ?? 1) > 1
      logger[unusual ? 'warn' : 'debug'](event, '[S3]')

      if (unusual)
        void persist(event)
    }
  }, { step: 'initialize', name: 'storageDiagnostics', priority: 'high' })
}
