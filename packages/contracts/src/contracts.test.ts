import { describe, expect, it } from 'bun:test'
import {
  AdminLoginResponseSchema,
  AdminUserRowSchema,
  applyAcl,
  AuthSessionSchema,
  CreateHighlightRequestSchema,
  LlmAnalysisSchema,
  PagePayloadSchema,
  UpdateBookSchema,
  UpdateHighlightRequestSchema,
} from './index'

describe('@injurka/insight-book-contracts', () => {
  it('accepts both web cookie-backed sessions (without refreshToken) and native keyring sessions', () => {
    const webSession = applyAcl(AuthSessionSchema, {
      accessToken: 'web-access-token',
      expiresIn: 900,
    }, 'test.webSession')

    expect(webSession.accessToken).toBe('web-access-token')
    expect(webSession.refreshToken).toBeUndefined()
    expect(webSession.expiresIn).toBe(900)

    const nativeSession = applyAcl(AuthSessionSchema, {
      accessToken: 'native-access-token',
      refreshToken: 'refresh-token-at-least-twenty-chars',
      expiresIn: 900,
    }, 'test.nativeSession')

    expect(nativeSession.refreshToken).toBe('refresh-token-at-least-twenty-chars')
  })

  it('allows note: null on highlight create and update contracts (fixes 422 drift)', () => {
    const createParsed = CreateHighlightRequestSchema.parse({
      bookId: 42,
      pageNum: 3,
      text: 'Highlighted sentence',
      note: null,
      color: 'yellow',
    })
    expect(createParsed.note).toBeNull()

    const updateParsed = UpdateHighlightRequestSchema.parse({
      note: null,
      color: 'green',
    })
    expect(updateParsed.note).toBeNull()
  })

  it('normalizes legacy LLM analysis keys via shared ACL schema', () => {
    const parsed = applyAcl(LlmAnalysisSchema, {
      translation: 'Привет',
      vocabulary: [
        { word: 'hello', pinyin: 'həˈloʊ', translation: 'привет', usageInContext: 'greeting' },
      ],
    }, 'test.llmAnalysis')

    expect(parsed.vocabulary).toHaveLength(1)
    expect(parsed.vocabulary[0]).toEqual({
      word: 'hello',
      transcription: 'həˈloʊ',
      meaning: 'привет',
      usageInContext: 'greeting',
    })
  })

  it('strips restricted fields and rejects publicStatus=public in UpdateBookSchema', () => {
    const parsed = UpdateBookSchema.parse({
      title: 'Safe Title',
      isPublic: true,
      coverUrl: '/evil.png',
    } as unknown)

    expect(parsed).toEqual({ title: 'Safe Title' })
    expect('isPublic' in parsed).toBe(false)
    expect(UpdateBookSchema.safeParse({ publicStatus: 'public' }).success).toBe(false)
  })

  it('handles nullable manga dimensions in PagePayloadSchema', () => {
    const parsed = applyAcl(PagePayloadSchema, {
      bookId: 7,
      pageNum: 1,
      totalPages: 24,
      content: '',
      type: 'manga',
      imageUrl: '/api/books/7/page/1/image',
      imageWidth: null,
      imageHeight: null,
    }, 'test.pagePayload')

    expect(parsed.imageWidth).toBeUndefined()
    expect(parsed.imageHeight).toBeUndefined()
  })

  it('validates admin login and user row contracts and reports ACL mismatches', () => {
    const login = applyAcl(AdminLoginResponseSchema, {
      accessToken: 'admin-jwt',
      expiresIn: 900,
      user: { id: 1, username: 'root', role: 'admin' },
    }, 'test.adminLogin')
    expect(login.accessToken).toBe('admin-jwt')

    const row = applyAcl(AdminUserRowSchema, {
      id: 1,
      username: 'alice',
      role: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
      segment: 'unexpected_segment',
    }, 'test.adminRow')
    expect(row.segment).toBe('never_activated')

    expect(() => applyAcl(AdminLoginResponseSchema, {
      user: { id: 1, username: 'root', role: 'admin' },
    }, 'test.missingToken')).toThrow('[ACL Error] Contract mismatch in test.missingToken')
  })
})
