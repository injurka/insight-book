import { expect, it, vi } from 'vitest'
import { AppEventBus } from './app-event-bus'

it('unsubscribes only the disposed app and ignores late registrations', () => {
  const events = new AppEventBus()
  const lifetime = new AbortController()
  const first = vi.fn()
  const second = vi.fn()
  const item = { word: 'read', language: 'en' }
  events.on('DICTIONARY:WORD_REMOVED', first, lifetime.signal)
  events.on('DICTIONARY:WORD_REMOVED', second)
  events.emit('DICTIONARY:WORD_REMOVED', item)
  lifetime.abort()
  events.on('DICTIONARY:WORD_REMOVED', first, lifetime.signal)
  events.emit('DICTIONARY:WORD_REMOVED', item)
  expect(first).toHaveBeenCalledExactlyOnceWith(item)
  expect(second).toHaveBeenCalledTimes(2)
})
