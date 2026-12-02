import type { ErrorCode } from '../constants/error-codes'
import { NotFoundError, ValidationError } from 'elysia'
import { ERROR_CODES } from '../constants/error-codes'
import { logger } from '../utils/logger'
import { getRequestUserId } from './auth'
import { getRequestId } from './request-context'
import { captureServerException } from './telemetry'

export class AppError extends Error {
  public readonly code: ErrorCode
  public readonly details?: Record<string, unknown>

  constructor(
    public readonly statusCode: number,
    codeOrMessage: ErrorCode,
    messageOrDetails?: string | Record<string, unknown>,
    details?: Record<string, unknown>,
  ) {
    let finalCode: ErrorCode
    let finalMessage: string
    let finalDetails: Record<string, unknown> | undefined

    if (typeof messageOrDetails === 'object' && messageOrDetails !== null) {
      finalDetails = messageOrDetails
      const isCode = !codeOrMessage.includes(' ') && codeOrMessage === codeOrMessage.toUpperCase()
      finalCode = isCode ? codeOrMessage : ERROR_CODES.SYSTEM.INTERNAL_SERVER_ERROR
      finalMessage = codeOrMessage
    }
    else {
      const isCode = !codeOrMessage.includes(' ') && codeOrMessage === codeOrMessage.toUpperCase()
      finalCode = isCode ? codeOrMessage : 'APP_ERROR'
      finalMessage = (typeof messageOrDetails === 'string' && messageOrDetails) ? messageOrDetails : codeOrMessage
      finalDetails = details
    }

    super(finalMessage)
    this.name = 'AppError'
    this.code = finalCode
    this.details = finalDetails
  }
}

export interface ProcessedError {
  status: number
  code: string
  message: string
  error: string
  details?: Record<string, unknown>
}

function parseZodErrorMessage(error: unknown): string {
  const zodError = error as { issues?: { path: string[], message: string }[], errors?: { path: string[], message: string }[] }
  const issues = zodError.issues || zodError.errors || []

  if (issues.length === 0)
    return 'Ошибка валидации данных.'

  return issues.map(e => `${e.path.join('.')}: ${e.message}`).join('; ')
}

export function extractErrorInfo(error: unknown): ProcessedError {
  if (error instanceof AppError) {
    return {
      status: error.statusCode,
      code: error.code,
      message: error.message,
      error: error.message,
      details: error.details,
    }
  }

  if (error && typeof error === 'object' && 'name' in error && error.name === 'ZodError') {
    const msg = parseZodErrorMessage(error)

    return {
      status: 400,
      code: ERROR_CODES.SYSTEM.VALIDATION_ERROR,
      message: msg,
      error: msg,
    }
  }

  if (error instanceof ValidationError) {
    let msg = 'Ошибка валидации данных.'

    try {
      const parsed = JSON.parse(error.message)
      msg = parsed.summary || parsed.message || msg
    }
    catch {
      msg = error.message || msg
    }

    return {
      status: 400,
      code: ERROR_CODES.SYSTEM.VALIDATION_ERROR,
      message: msg,
      error: msg,
    }
  }

  if (error instanceof NotFoundError) {
    return {
      status: 404,
      code: 'NOT_FOUND',
      message: error.message || 'Not Found',
      error: error.message || 'Not Found',
    }
  }

  return {
    status: 500,
    code: ERROR_CODES.SYSTEM.INTERNAL_SERVER_ERROR,
    message: 'Internal server error',
    error: 'Internal server error',
  }
}

export function handleElysiaError({
  error,
  set,
  request,
}: {
  error: unknown
  set: { status?: number | string }
  request?: Request
}): ProcessedError {
  const processed = extractErrorInfo(error)
  set.status = processed.status

  if (processed.status >= 500) {
    const requestId = getRequestId(request)
    const userId = getRequestUserId(request)
    let path: string | undefined

    if (request) {
      try {
        path = new URL(request.url).pathname
      }
      catch { }
    }

    logger.error({
      err: error,
      requestId,
      userId,
      method: request?.method,
      path,
      code: processed.code,
    }, '[Unhandled API Error]')

    captureServerException(error, {
      requestId,
      userId,
      method: request?.method,
      path,
      extra: { code: processed.code },
    })
  }

  return processed
}
