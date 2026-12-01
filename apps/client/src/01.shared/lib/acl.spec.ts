import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { applyAcl } from './acl'

afterEach(() => vi.restoreAllMocks())

describe('applyAcl', () => {
  it('returns parsed, transformed data and defaults', () => {
    expect(applyAcl(z.object({ count: z.coerce.number(), label: z.string().default('default') }), { count: '12' }, 'test')).toEqual({ count: 12, label: 'default' })
  })

  it('reports a contextual contract error with validation details', () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => applyAcl(z.object({ count: z.number() }), { count: 'wrong' }, 'book')).toThrow('[ACL Error] Contract mismatch in book')
    expect(logError).toHaveBeenCalledWith('[ACL Error] Contract mismatch in book:', expect.objectContaining({
      properties: expect.objectContaining({ count: expect.anything() }),
    }))
  })
})
