import type { ProductEventFeedItem } from '~/01.shared/types/models'
import { describe, expect, it } from 'vitest'
import { formatEventMetaTags } from '~/03.domain/user'
import { groupUserEvents } from './group-user-events'

function makeEvent(overrides: Partial<ProductEventFeedItem> & { id: number, createdAt: string }): ProductEventFeedItem {
  return {
    userId: 1,
    username: 'demo',
    avatarUrl: null,
    event: 'ai_analyze',
    category: 'ai',
    label: 'AI-разбор предложения',
    meta: { language: 'ru', customLlm: false },
    ...overrides,
  }
}

describe('formatEventMetaTags', () => {
  it('hides customLlm when false and renders it when true', () => {
    expect(formatEventMetaTags({ language: 'ru', customLlm: false })).toEqual(['RU'])
    expect(formatEventMetaTags({ language: 'ru', customLlm: 'no' })).toEqual(['RU'])
    expect(formatEventMetaTags({ language: 'ru', customLlm: true })).toEqual(['RU', 'Свой LLM'])
  })

  it('prefers bookTitle over bookId and formats small sizes cleanly', () => {
    expect(formatEventMetaTags({ bookId: 84, bookTitle: 'Дюна' })).toEqual(['«Дюна»'])
    expect(formatEventMetaTags({ format: 'docx', size_mb: 0 })).toEqual(['DOCX', '< 1 МБ'])
    expect(formatEventMetaTags({ format: 'epub', size_kb: 420 })).toEqual(['EPUB', '420 КБ'])
    expect(formatEventMetaTags({ vote: 'up', limitType: 'tokens' })).toEqual(['Лайк', 'Лимит токенов'])
  })
})

describe('groupUserEvents', () => {
  it('groups events by day, splits visits by 30-min gap, and collapses consecutive bursts', () => {
    const now = new Date('2026-12-07T12:00:00Z')
    const items: ProductEventFeedItem[] = [
      makeEvent({
        id: 1,
        event: 'login_success',
        category: 'auth',
        label: 'Вход',
        meta: null,
        createdAt: '2026-12-07T11:30:00Z',
      }),
      makeEvent({ id: 2, createdAt: '2026-12-07T09:17:00Z' }),
      makeEvent({ id: 3, createdAt: '2026-12-07T09:12:00Z' }),
      makeEvent({ id: 4, createdAt: '2026-12-07T09:05:00Z' }),
      makeEvent({
        id: 5,
        event: 'word_saved_to_dict',
        category: 'learning',
        label: 'Сохранение слова',
        meta: { language: 'ru' },
        createdAt: '2026-12-07T09:01:00Z',
      }),
      makeEvent({
        id: 6,
        event: 'book_opened',
        category: 'reader',
        label: 'Открытие книги',
        meta: { bookTitle: 'Дюна' },
        createdAt: '2026-12-06T18:00:00Z',
      }),
    ]

    const days = groupUserEvents(items, now)
    expect(days).toHaveLength(2)
    expect(days[0].label).toBe('Сегодня')
    expect(days[0].totalEvents).toBe(5)
    expect(days[0].visits).toHaveLength(2)

    expect(days[0].visits[0].totalEvents).toBe(1)
    expect(days[0].visits[1].totalEvents).toBe(4)
    expect(days[0].visits[1].entries).toHaveLength(2)
    expect(days[0].visits[1].entries[0].count).toBe(3)
    expect(days[0].visits[1].entries[0].firstIso).toBe('2026-12-07T09:05:00Z')
    expect(days[0].visits[1].entries[0].lastIso).toBe('2026-12-07T09:17:00Z')

    expect(days[1].label).toBe('Вчера')
    expect(days[1].visits).toHaveLength(1)
  })
})
