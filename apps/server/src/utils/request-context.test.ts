import { expect, it } from 'bun:test'
import { getRequestId, resolveRequestId } from './request-context'

it('records and reuses a caller-supplied request ID', () => {
  const request = new Request('http://localhost', { headers: { 'X-Request-Id': 'book-request.01' } })

  expect(getRequestId(request)).toBeUndefined()
  expect(resolveRequestId(request)).toBe('book-request.01')
  expect(resolveRequestId(request)).toBe('book-request.01')
  expect(getRequestId(request)).toBe('book-request.01')
})

it.each([undefined, 'short', 'bad request id', 'a'.repeat(65)])('generates a stable ID for input %j', (id) => {
  const request = new Request('http://localhost', { headers: id ? { 'X-Request-Id': id } : {} })

  const generated = resolveRequestId(request)
  expect(generated).toMatch(/^[a-f\d-]{36}$/)
  expect(resolveRequestId(request)).toBe(generated)
  expect(getRequestId(request)).toBe(generated)
  expect(resolveRequestId(new Request(request))).not.toBe(generated)
})
