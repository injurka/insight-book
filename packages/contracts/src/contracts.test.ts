import { describe, expect, it } from 'bun:test'
import {
  AdminLoginResponseSchema,
  AdminUserRowSchema,
  applyAcl,
  AuthLoginResponseSchema,
  AuthMeResponseSchema,
  AuthSessionSchema,
  CreateHighlightRequestSchema,
  LlmAnalysisSchema,
  PagePayloadSchema,
  PublicBooksResponseSchema,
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

  it('parses public books response even when stats contain JSON-encoded posDistribution/topWords or omit them', () => {
    const parsed = applyAcl(PublicBooksResponseSchema, {
      data: [
        {
          id: 74,
          userId: 1,
          type: 'fb2',
          title: 'Sample Public Book',
          author: null,
          coverUrl: null,
          filePath: 'books/sample.fb2',
          language: 'en',
          totalPages: 42,
          currentPage: null,
          createdAt: '2026-12-02 20:00:00',
          stats: {
            bookId: 74,
            description: 'Desc',
            difficulty: 'B1',
            tags: ['fiction'],
            totalChars: 12000,
            uniqueChars: 400,
            posDistribution: '{"NOUN":120,"VERB":80}',
            topWords: '{"nouns":[{"word":"book","pos":"NOUN","count":15}],"verbs":[],"adjs":[],"properNouns":[],"rareWords":[]}',
            lexicalDiversity: 52,
          },
        },
        {
          id: 75,
          userId: 1,
          type: 'epub',
          title: 'Lightweight Catalog Book',
          author: 'Author',
          coverUrl: null,
          filePath: 'books/light.epub',
          language: 'zh',
          totalPages: 10,
          currentPage: null,
          createdAt: '2026-12-02 20:00:00',
          stats: {
            bookId: 75,
            description: null,
            difficulty: null,
            tags: ['classic'],
            totalChars: 1000,
            uniqueChars: 200,
          },
        },
      ],
      total: 2,
      page: 1,
      limit: 20,
    }, 'book.getPublic()')

    expect(parsed.data).toHaveLength(2)
    expect(parsed.data[0].stats?.posDistribution).toEqual({ NOUN: 120, VERB: 80 })
    expect(parsed.data[1].stats?.posDistribution).toBeUndefined()
  })
})

it('preserves custom subscription tiers through login and profile refresh', () => {
  const user = { id: 42, subscriptionTier: 'student', bookLimit: 12 }
  expect(AuthLoginResponseSchema.parse({ user, token: 'test' }).user).toMatchObject(user)
  expect(AuthMeResponseSchema.parse({ user }).user).toMatchObject(user)
})
