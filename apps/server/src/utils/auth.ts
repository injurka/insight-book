import { Elysia } from 'elysia'
import jwt from 'jsonwebtoken'
import { AUTH_MODE, JWT_SECRET } from '../config'
import { ERROR_CODES } from '../constants/error-codes'
import { AppError } from './errors'

const requestUserIds = new WeakMap<Request, number>()

export function getRequestUserId(req?: Request): number | undefined {
  return req ? requestUserIds.get(req) : undefined
}

export function verifyAccessToken(token: string): number | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })

    if (typeof decoded !== 'string' && Number.isSafeInteger(decoded.userId) && decoded.userId > 0) {
      return decoded.userId
    }
  }
  catch { }

  return null
}

function extractUserIdFromRequest(request: Request): { userId: number | null, hasAuthHeader: boolean } {
  if (AUTH_MODE === 'single') {
    requestUserIds.set(request, 1)

    return { userId: 1, hasAuthHeader: true }
  }

  const authHeader = request.headers.get('Authorization')

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { userId: null, hasAuthHeader: false }
  }

  const token = authHeader.split(' ')[1]
  const userId = verifyAccessToken(token)

  if (userId) {
    requestUserIds.set(request, userId)
  }

  return { userId, hasAuthHeader: true }
}

/** Строгий auth-плагин: требует валидный токен (или AUTH_MODE=single) и отдаёт `userId: number`. */
export const authPlugin = new Elysia({ name: 'auth' })
  .derive({ as: 'scoped' }, ({ request }) => {
    const { userId, hasAuthHeader } = extractUserIdFromRequest(request)

    if (!userId) {
      throw new AppError(401, hasAuthHeader ? ERROR_CODES.AUTH.INVALID_TOKEN : ERROR_CODES.AUTH.UNAUTHORIZED, hasAuthHeader ? 'Invalid token' : 'Unauthorized')
    }

    return { userId }
  })

/**
 * Опциональный auth-плагин (для контроллеров со смешанными публичными и защищёнными маршрутами).
 * Защищённые маршруты используют scoped macro `{ requireAuth: true }`.
 */
export const optionalAuthPlugin = new Elysia({ name: 'optionalAuth' })
  .derive({ as: 'scoped' }, ({ request }) => {
    const { userId } = extractUserIdFromRequest(request)

    return { userId }
  })
  .macro({
    requireAuth(value: boolean) {
      if (!value)
        return

      return {
        beforeHandle: ({ userId }: { userId?: number | null }) => {
          if (!userId)
            throw new AppError(401, ERROR_CODES.AUTH.UNAUTHORIZED, 'Unauthorized')
        },
      }
    },
  })
