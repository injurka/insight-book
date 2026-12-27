// @vitest-environment jsdom
import type { Book } from '~/01.shared/types/models'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  attachCachedCover,
  registerBookCoverUrl,
  revokeAllBookCoverUrls,
  revokeBookCoverUrl,
} from './book-cover.service'

const mocks = vi.hoisted(() => ({
  getLocalCover: vi.fn(),
}))

vi.mock('~/03.domain/repositories', () => ({
  useRepos: () => ({
    book: {
      getLocalCover: mocks.getLocalCover,
    },
  }),
}))

describe('book-cover.service', () => {
  let nextId = 1
  const createObjectUrlSpy = vi.fn()
  const revokeObjectUrlSpy = vi.fn()

  beforeEach(() => {
    nextId = 1
    vi.clearAllMocks()
    createObjectUrlSpy.mockImplementation(() => `blob:cover-${nextId++}`)
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: createObjectUrlSpy,
      revokeObjectURL: revokeObjectUrlSpy,
    }))
    revokeAllBookCoverUrls()
    revokeObjectUrlSpy.mockClear()
  })

  afterEach(() => {
    revokeAllBookCoverUrls()
  })

  it('revokes previous Blob URL when registering a new cover for the same book', () => {
    const url1 = registerBookCoverUrl(1, new Blob(['a']))
    const url2 = registerBookCoverUrl(1, new Blob(['b']))

    expect(url1).toBe('blob:cover-1')
    expect(url2).toBe('blob:cover-2')
    expect(revokeObjectUrlSpy).toHaveBeenCalledExactlyOnceWith('blob:cover-1')
  })

  it('reuses already registered Blob URL across repeated attachCachedCover calls', async () => {
    mocks.getLocalCover.mockResolvedValue(new Blob(['cover']))
    const first = { id: 7, coverUrl: '/api/cover/7' } as Book
    const second = { id: 7, coverUrl: '/api/cover/7' } as Book

    await attachCachedCover(first)
    await attachCachedCover(second)

    expect(mocks.getLocalCover).toHaveBeenCalledTimes(1)
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(first.localCoverUrl).toBe('blob:cover-1')
    expect(second.localCoverUrl).toBe('blob:cover-1')
  })

  it('revokes single and all cover Blob URLs cleanly', () => {
    registerBookCoverUrl(10, new Blob(['x']))
    registerBookCoverUrl(20, new Blob(['y']))

    revokeBookCoverUrl(10)
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:cover-1')

    revokeAllBookCoverUrls()
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:cover-2')
  })
})
