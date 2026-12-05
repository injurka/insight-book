import { expect, it, spyOn } from 'bun:test'
import { Elysia, t } from 'elysia'
import { z } from 'zod'
import { ERROR_CODES } from '../constants/error-codes'
import { AppError, extractErrorInfo, handleElysiaError } from './errors'
import { logger } from './logger'
import { resolveRequestId } from './request-context'

it('responds generically to unexpected failures and logs the original error with request context', () => {
  const logged = spyOn(logger, 'error').mockImplementation(() => {})

  try {
    const set: { status?: number | string } = {}
    const error = new Error('Unexpected DB failure')
    const request = new Request('http://localhost/api/books/1/info?private=1', {
      headers: { 'X-Request-Id': 'book-request-1234' },
    })
    resolveRequestId(request)

    expect(handleElysiaError({ error, set, request })).toEqual({
      status: 500,
      code: ERROR_CODES.SYSTEM.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
      error: 'Internal server error',
    })
    expect(set.status).toBe(500)
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({
      err: error,
      requestId: 'book-request-1234',
      method: 'GET',
      path: '/api/books/1/info',
      code: ERROR_CODES.SYSTEM.INTERNAL_SERVER_ERROR,
    }), '[Unhandled API Error]')
  }
  finally {
    logged.mockRestore()
  }
})

it('preserves application error codes and details', () => {
  const error = new AppError(
    409,
    ERROR_CODES.SYSTEM.VALIDATION_ERROR,
    'Version conflict',
    { revision: 2 },
  )

  expect(extractErrorInfo(error)).toEqual({
    status: 409,
    code: ERROR_CODES.SYSTEM.VALIDATION_ERROR,
    message: 'Version conflict',
    error: 'Version conflict',
    details: { revision: 2 },
  })
})

it('converts Zod issues to a validation response', () => {
  const result = z.object({ name: z.string() }).safeParse({ name: 7 })
  expect(extractErrorInfo(result.error)).toMatchObject({
    status: 400,
    code: ERROR_CODES.SYSTEM.VALIDATION_ERROR,
    message: expect.stringContaining('name:'),
  })
})

it('serializes Elysia validation and not-found failures', async () => {
  const app = new Elysia().onError(handleElysiaError).post('/item', ({ body }) => body, { body: t.Object({ id: t.Number() }) })

  const invalid = await app.handle(new Request('http://localhost/item', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'wrong' }),
  }))
  const missing = await app.handle(new Request('http://localhost/missing'))

  expect(invalid.status).toBe(400)
  expect(await invalid.json()).toMatchObject({ code: ERROR_CODES.SYSTEM.VALIDATION_ERROR })
  expect(missing.status).toBe(404)
  expect(await missing.json()).toMatchObject({ code: 'NOT_FOUND' })
})
