import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTracking } from './use-tracking'

const mocks = vi.hoisted(() => ({ productEvent: vi.fn() }))
vi.mock('~/00.infrastructure/telemetry/product-events.service', () => ({
  enqueueProductEvent: mocks.productEvent,
}))
beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('useTracking', () => {
  it('enqueues product events and keeps optional data intact', () => {
    useTracking().trackEvent('pwa_installed')
    useTracking().trackEvent('book_opened', { bookId: 7 })
    expect(mocks.productEvent.mock.calls).toEqual([
      ['pwa_installed', undefined],
      ['book_opened', { bookId: 7 }],
    ])
  })

  it('uses the document title by default and respects an explicit empty title', () => {
    document.title = 'Reader'
    useTracking().trackPageview('/reader')
    useTracking().trackPageview('/reader', '')
    expect(mocks.productEvent.mock.calls).toEqual([
      ['page_view', { url: '/reader', title: 'Reader' }],
      ['page_view', { url: '/reader', title: '' }],
    ])
    vi.stubGlobal('document', undefined)
    expect(() => useTracking().trackPageview('/')).not.toThrow()
  })
})
