import { expect, it, spyOn } from 'bun:test'
import { createRateLimiter, getClientIp, setRequestRemoteIp } from './rate-limit'

it('uses rightmost X-Forwarded-For hop instead of spoofable leftmost header', () => {
  const req = new Request('http://localhost/api/auth/login', {
    headers: { 'X-Forwarded-For': '1.2.3.4, 203.0.113.9' },
  })
  setRequestRemoteIp(req, '172.18.0.2')
  expect(getClientIp(req)).toBe('203.0.113.9')

  const directReq = new Request('http://localhost/api/auth/login', {
    headers: { 'X-Forwarded-For': '1.2.3.4' },
  })
  setRequestRemoteIp(directReq, '198.51.100.7')
  expect(getClientIp(directReq)).toBe('198.51.100.7')
})

it('limits each key independently and resets the count when its window expires', () => {
  const clock = spyOn(Date, 'now').mockReturnValue(10_000)

  try {
    const check = createRateLimiter(2, 1_000)
    check('reader-a')
    check('reader-a')
    expect(() => check('reader-a')).toThrow(expect.objectContaining({ statusCode: 429 }))
    expect(() => check('reader-b')).not.toThrow()

    clock.mockReturnValue(11_001)
    expect(() => check('reader-a')).not.toThrow()
    expect(() => check('reader-a')).not.toThrow()
    expect(() => check('reader-a')).toThrow(expect.objectContaining({ statusCode: 429 }))
  }
  finally {
    clock.mockRestore()
  }
})
