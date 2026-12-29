import type { LlmConfig } from '../types'
import type { TokenReservation } from './token-reservation'
import { and, eq, sql } from 'drizzle-orm'
import { db } from '../db'
import * as schema from '../db/schema'
import { logger } from '../utils/logger'
import { providerName } from './ai-metrics'

export interface AudioDurationMetadata {
  inputAudioSeconds?: number
  outputAudioSeconds?: number
}

export async function writeUsageWithRetry<T>(write: () => Promise<T>) {
  const delays = [25, 75, 200, 500]

  for (const delay of delays) {
    try {
      return await write()
    }
    catch (error) {
      // libSQL rolls back a failed batch before releasing the connection.
      const cause = error instanceof Error && error.cause ? error.cause : error

      if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'SQLITE_BUSY')
        throw error

      await Bun.sleep(delay)
    }
  }

  return write()
}

export function trackConfiguredUsage(
  config: LlmConfig | undefined,
  userId: number,
  action: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
  inputText?: string,
  outputText?: string,
  audioDuration?: AudioDurationMetadata,
  reservation?: TokenReservation,
) {
  const kind = action === 'tts_generation' ? 'tts' : action.includes('_stt') ? 'stt' : action.startsWith('ocr_') ? 'ocr' : 'llm'
  const provider = config ? providerName(config, kind) : 'unknown'

  return trackTokenUsage(
    userId,
    action,
    model,
    inputTokens,
    outputTokens,
    inputText,
    outputText,
    audioDuration,
    provider,
    reservation,
  )
}

function normalizeTokenCount(value: number) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

export async function trackTokenUsage(
  userId: number,
  action: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
  inputText?: string,
  outputText?: string,
  audioDuration?: AudioDurationMetadata,
  provider?: string,
  reservation?: TokenReservation,
) {
  inputTokens = normalizeTokenCount(inputTokens)
  outputTokens = normalizeTokenCount(outputTokens)

  if (!userId || (!inputTokens && !outputTokens && !audioDuration?.inputAudioSeconds && !audioDuration?.outputAudioSeconds))
    return

  if (reservation && (reservation.userId !== userId || reservation.settled))
    throw new Error('Invalid token reservation')

  const actual = Math.max(0, Math.ceil(inputTokens + outputTokens))
  // Provider usage is recorded in full even if an external provider ignores the cap.
  const charged = reservation ? Math.min(reservation.amount, actual) : actual

  if (charged !== actual)
    logger.warn({ userId, model, charged, actual }, 'Provider exceeded reserved token budget')

  const date = new Date().toISOString().split('T')[0]
  const inSec = audioDuration?.inputAudioSeconds ? Math.round(audioDuration.inputAudioSeconds * 100) / 100 : 0
  const outSec = audioDuration?.outputAudioSeconds ? Math.round(audioDuration.outputAudioSeconds * 100) / 100 : 0

  try {
    await writeUsageWithRetry(() => db.batch([
      db.insert(schema.tokenUsage).values({
        userId,
        date,
        provider,
        calls: 1,
        action,
        model,
        inputTokens,
        outputTokens,
        audioInputSeconds: inSec,
        audioOutputSeconds: outSec,
      }).onConflictDoUpdate({
        target: [schema.tokenUsage.userId, schema.tokenUsage.date, schema.tokenUsage.action, schema.tokenUsage.model, schema.tokenUsage.provider],
        set: {
          calls: sql`${schema.tokenUsage.calls} + 1`,
          inputTokens: sql`${schema.tokenUsage.inputTokens} + ${inputTokens}`,
          outputTokens: sql`${schema.tokenUsage.outputTokens} + ${outputTokens}`,
          audioInputSeconds: sql`COALESCE(${schema.tokenUsage.audioInputSeconds}, 0) + ${inSec}`,
          audioOutputSeconds: sql`COALESCE(${schema.tokenUsage.audioOutputSeconds}, 0) + ${outSec}`,
        },
      }),
      db.update(schema.users).set({
        usedTokens: sql`${schema.users.usedTokens} + ${charged}`,
      }).where(and(eq(schema.users.id, userId), reservation ? eq(schema.users.periodStart, reservation.periodStart) : undefined)),
      ...(reservation
        ? [
            db.update(schema.limitHistory).set({
              usedTokens: sql`${schema.limitHistory.usedTokens} + ${charged}`,
            }).where(and(eq(schema.limitHistory.userId, userId), eq(schema.limitHistory.periodStart, reservation.periodStart))),
            db.delete(schema.tokenReservations).where(eq(schema.tokenReservations.id, reservation.id)),
          ]
        : []),
      db.insert(schema.llmLogs).values({
        userId,
        action,
        model,
        inputTokens,
        outputTokens,
        inputText,
        outputText,
        audioInputSeconds: inSec > 0 ? inSec : null,
        audioOutputSeconds: outSec > 0 ? outSec : null,
      }),
    ]))

    if (reservation)
      reservation.settled = true
  }
  catch (error) {
    logger.error(error, '[Token Tracker Error]')

    if (reservation)
      throw error
  }
}
