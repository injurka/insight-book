import type { LlmConfig, ModelMessage } from '../types'
import { AppError } from './errors'
import { extractLlmConfig } from './helpers'

// A text workflow can require several turns (schema repair, quiz review).
// Hand each prompt back to the requesting device. Never accept its OAuth token.
export interface Turn {
  deviceTurn: string
  messages: ModelMessage[]
}

interface Pending {
  userId: number
  resume: (text: string | null) => Promise<unknown>
}

const pending = new Map<string, Pending>()

export function resumeDeviceText(userId: number, ticket: string, text: string | null) {
  const turn = pending.get(ticket)

  if (!turn || turn.userId !== userId)
    throw new AppError(404, 'DEVICE_TURN_NOT_FOUND', 'Unknown or expired device request')

  return turn.resume(text)
}

export function runText<T>(request: Request, userId: number, run: (config: LlmConfig) => Promise<T>): Promise<T | Turn> {
  const config = extractLlmConfig(request)

  if (config.url !== 'insight-device://v1' || !config.isCustom)
    return run(config)

  const model = config.model

  if (!model || !/^[\w.-]{1,100}$/.test(model))
    throw new AppError(400, 'INVALID_DEVICE_MODEL', 'Invalid device model')

  let next = Promise.withResolvers<T | Turn>()
  const first = next.promise
  let stopped = false
  const deviceGenerate = (messages: ModelMessage[]) => {
    if (stopped || pending.size >= 256 || Array.from(pending.values()).filter(p => p.userId === userId).length >= 16)
      throw new AppError(429, 'DEVICE_BUSY', 'Device queue unavailable')

    const ticket = crypto.randomUUID()
    const reply = Promise.withResolvers<string>()
    const timer = setTimeout(() => {
      pending.delete(ticket)
      stopped = true
      reply.reject(new AppError(408, 'DEVICE_TIMEOUT', 'Device generation timed out'))
    }, 150_000)
    timer.unref()
    pending.set(ticket, {
      userId,
      resume(text) {
        clearTimeout(timer)
        pending.delete(ticket)
        next = Promise.withResolvers<T | Turn>()

        if (text === null) {
          stopped = true
          reply.reject(new AppError(422, 'DEVICE_CANCELLED', 'Device generation cancelled'))

          return Promise.resolve({ cancelled: true })
        }

        reply.resolve(text)

        return next.promise
      },
    })
    next.resolve({ deviceTurn: ticket, messages })

    return reply.promise
  }

  const device = {
    ...config,
    key: undefined,
    fallbackModel: undefined,
    deviceGenerate,
    deviceId: crypto.randomUUID(),
  }
  void run(device).then((result) => {
    if (!stopped)
      next.resolve(result)
  }, (error) => {
    if (!stopped)
      next.reject(error)
  })

  return first
}
