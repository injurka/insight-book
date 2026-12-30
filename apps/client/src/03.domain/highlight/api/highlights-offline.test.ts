import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { acceptAuthSession, clearAuthSession } from '~/00.infrastructure/http/auth-session.service'
import { registerAuthContext, resetAuthContext } from '~/01.shared/lib/auth-context'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import 'fake-indexeddb/auto'

const highlights = vi.hoisted(() => ({
  list: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  delete: vi.fn(),
}))
vi.mock('~/00.infrastructure/http/api.service', () => ({ api: { highlights } }))

const { offlineDb } = await import('~/00.infrastructure/database/offline-db')
const { offlineService } = await import('~/00.infrastructure/database/offline.service')
const { outboxService, conflictedHighlightDrafts } = await import('~/00.infrastructure/outbox/outbox.service')
const { DefaultHighlightsRepository } = await import('./highlights.repository')

const quote = {
  id: 21,
  userId: 1,
  bookId: 10,
  text: 'Quote',
  note: 'before',
  color: 'yellow',
  pageNum: 1,
  createdAt: '2026-03-01',
}

function connected(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: online })
}

beforeEach(async () => {
  await Promise.all(offlineDb.tables.map(table => table.clear()))
  vi.resetAllMocks()
  localStorage.clear()
  connected(true)
  await acceptAuthSession({ token: 'test' }, undefined, { broadcast: false })
  localStorage.setItem('insight_uid', '1')
  registerAuthContext(() => ({ userId: 1, isSingleMode: false }))
  setAuthQueryScope('1')
  highlights.list.mockResolvedValue([quote])
})

afterEach(() => {
  outboxService.resetRuntimeState()
  resetAuthContext()
  clearAuthSession({ broadcast: false })
  setAuthQueryScope(null)
  connected(true)
  localStorage.clear()
})

it('preserves the latest edit while a previous update is waiting to retry', async () => {
  const repo = new DefaultHighlightsRepository()
  await repo.list(10)
  connected(false)
  await repo.update(quote.id, { note: 'earlier', color: 'blue' })
  connected(true)
  highlights.update.mockRejectedValueOnce(Object.assign(new Error('down'), { status: 503, retryAfter: '60' }))
  expect((await outboxService.flush()).remaining).toBe(1)
  const updated = { ...quote, note: 'latest', color: 'blue' }
  highlights.update.mockResolvedValue(updated)
  await repo.update(quote.id, { note: 'latest' })
  await offlineDb.outboxMutations.toCollection().modify({ nextRetryAt: 0 })
  await outboxService.flush()
  expect(highlights.update.mock.calls.map(args => args[1])).toEqual([{ note: 'earlier', color: 'blue' }, { note: 'latest', color: 'blue' }])
  expect(await offlineDb.outboxMutations.count()).toBe(0)
  expect(await offlineService.getHighlights(10)).toMatchObject([updated])
})

it('projects unsent edits and deletions into book and notebook lists after reopening', async () => {
  const repo = new DefaultHighlightsRepository()
  const second = { ...quote, id: 22 }
  highlights.list.mockResolvedValue([quote, second])
  await repo.list(10)
  connected(false)
  await repo.update(quote.id, { note: null, translation: 'edited' })
  await repo.delete(second.id)
  outboxService.resetRuntimeState()
  const reopened = new DefaultHighlightsRepository()
  const expected = [{ ...quote, note: null, translation: 'edited' }]
  highlights.list.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  expect(await reopened.list(10)).toMatchObject(expected)
  connected(true)
  expect(await reopened.list()).toMatchObject(expected)
  expect(await reopened.list(10)).toMatchObject(expected)
})

it('does not let the acknowledgement for an in-flight update clear the next edit', async () => {
  const repo = new DefaultHighlightsRepository()
  const response = Promise.withResolvers<typeof quote>()
  const started = Promise.withResolvers<void>()
  connected(false)
  await repo.update(quote.id, { note: 'first' })
  connected(true)
  highlights.update.mockImplementationOnce(() => {
    started.resolve()

    return response.promise
  })
  const sync = outboxService.flush()
  await started.promise
  await repo.update(quote.id, { note: 'later' })
  connected(false)
  response.resolve({ ...quote, note: 'first' })
  await sync
  expect(await offlineDb.outboxMutations.count()).toBe(1)
  connected(true)
  highlights.update.mockResolvedValueOnce({ ...quote, note: 'later' })
  await outboxService.flush()
  expect(highlights.update).toHaveBeenLastCalledWith(quote.id, { note: 'later' })
})

async function queueLegacyEdit() {
  const now = Date.now()
  const data = {
    bookId: 10,
    text: quote.text,
    color: quote.color,
    pageNum: 1,
    note: 'legacy edit',
  }
  await offlineDb.outboxMutations.add({
    type: 'highlights.create',
    scope: 'u1',
    dedupeKey: 'highlights.create:-10',
    idempotencyKey: 'legacy-quote',
    payload: { tempId: -10, data },
    revision: 1,
    createStarted: true,
    status: 'pending',
    attempts: 0,
    nextRetryAt: 0,
    createdAt: now,
    updatedAt: now,
  })
  highlights.create.mockResolvedValue(quote)
}

it('keeps an ambiguous legacy edit available for review without overwriting the remote version', async () => {
  await queueLegacyEdit()
  expect(await outboxService.flush()).toMatchObject({ failed: 1, remaining: 0 })
  await outboxService.retryFailed()
  expect(highlights.update).not.toHaveBeenCalled()
  await expect(outboxService.enqueueHighlightDelete(-10)).rejects.toThrow('no longer editable')
  expect(highlights.delete).not.toHaveBeenCalled()
  expect(await offlineDb.outboxMutations.toArray()).toMatchObject([{ status: 'failed', conflictedChange: true }])
  expect(conflictedHighlightDrafts.value).toMatchObject([{ bookId: 10, text: quote.text, note: 'legacy edit' }])
  expect(await new DefaultHighlightsRepository().list()).toMatchObject([quote])
  await outboxService.retryFailed(undefined, true)
  expect(await offlineDb.outboxMutations.count()).toBe(0)
  expect(conflictedHighlightDrafts.value).toEqual([])
})

it('does not reintroduce a draft when an old refresh resolves after account changes', async () => {
  await queueLegacyEdit()
  await outboxService.flush()
  expect(conflictedHighlightDrafts.value).toHaveLength(1)
  const late = outboxService.refreshPendingCount()
  setAuthQueryScope(null)
  outboxService.resetRuntimeState()
  expect(conflictedHighlightDrafts.value).toEqual([])
  setAuthQueryScope('1')
  await late
  expect(conflictedHighlightDrafts.value).toEqual([])
  await outboxService.refreshPendingCount()
  expect(conflictedHighlightDrafts.value).toHaveLength(1)

  const lateAfterReset = outboxService.refreshPendingCount()
  outboxService.resetRuntimeState()
  await lateAfterReset
  expect(conflictedHighlightDrafts.value).toEqual([])

  const lateForAnotherAccount = outboxService.refreshPendingCount()
  outboxService.resetRuntimeState()
  localStorage.setItem('insight_uid', '2')
  setAuthQueryScope('2')
  await lateForAnotherAccount
  await outboxService.refreshPendingCount()
  expect(conflictedHighlightDrafts.value).toEqual([])
})

it('keeps earlier ambiguous edits when another edit follows the application upgrade', async () => {
  await queueLegacyEdit()
  await outboxService.enqueueHighlightUpdate(-10, { color: 'blue' })
  await outboxService.flush()
  expect(conflictedHighlightDrafts.value).toMatchObject([{ note: 'legacy edit', color: 'blue' }])
  expect(highlights.update).not.toHaveBeenCalled()
})

it('distinguishes a previously empty notebook from an unavailable one offline', async () => {
  const repo = new DefaultHighlightsRepository()
  highlights.list.mockResolvedValueOnce([])
  expect(await repo.list()).toEqual([])
  connected(false)
  highlights.list.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  expect(await new DefaultHighlightsRepository().list()).toEqual([])
})

it('reopens the notebook without a connection, keeping updates and other books separate', async () => {
  const repo = new DefaultHighlightsRepository()
  const other = { ...quote, bookId: 11, id: 23, note: 'other' }
  highlights.list.mockResolvedValue([quote, other])
  await repo.list()
  connected(false)
  await repo.update(quote.id, { note: 'edited' })
  connected(true)
  await repo.list()
  expect(await offlineService.getHighlights(10)).toMatchObject([{ ...quote, note: 'edited' }])
  expect(await offlineService.getHighlights(11)).toMatchObject([other])
  connected(false)
  highlights.list.mockRejectedValue(new TypeError('Failed to fetch'))
  const reopened = new DefaultHighlightsRepository()
  expect(await reopened.list()).toMatchObject([{ ...quote, note: 'edited' }, other])
  expect(await reopened.list(11)).toMatchObject([other])
})

it('retains the cached text behind an edit omitted by the server, without carrying forward unrelated rows', async () => {
  const repo = new DefaultHighlightsRepository()
  highlights.list.mockResolvedValueOnce([quote, { ...quote, id: 22 }])
  await repo.list()
  connected(false)
  await repo.update(quote.id, { note: 'edited' })
  connected(true)
  highlights.list.mockResolvedValue([])
  const expected = [{ ...quote, note: 'edited' }]
  expect(await repo.list()).toMatchObject(expected)
  expect(await repo.list(10)).toMatchObject(expected)
  expect(await offlineService.getHighlights(10)).toMatchObject(expected)
})

it('persists a first creation and commits a retried deletion even if the server already deleted it', async () => {
  const repo = new DefaultHighlightsRepository()
  highlights.create.mockResolvedValueOnce(quote)
  await repo.create(quote)
  expect(await offlineService.getHighlights(10)).toMatchObject([quote])
  connected(false)
  await repo.delete(quote.id)
  connected(true)
  highlights.delete.mockRejectedValueOnce(Object.assign(new Error('missing'), { status: 404 }))
  expect(await outboxService.flush()).toMatchObject({ remaining: 0, failed: 0 })
  expect(await offlineService.getHighlights(10)).toEqual([])
})

it('does not expose a late notebook response or cached edits after changing accounts', async () => {
  const repo = new DefaultHighlightsRepository()
  await repo.list()
  connected(false)
  await repo.update(quote.id, { note: 'private' })
  connected(true)
  const body = Promise.withResolvers<typeof quote[]>()
  highlights.list.mockReturnValueOnce(body.promise)
  const pending = repo.list()
  localStorage.setItem('insight_uid', '2')
  setAuthQueryScope('2')
  body.resolve([quote])
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(await offlineService.getHighlights(10)).toBeNull()
  highlights.list.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  await expect(repo.list()).rejects.toThrow('Failed to fetch')
})

it('reloads a notebook response superseded by an update without storing the stale note', async () => {
  const repo = new DefaultHighlightsRepository()
  const body = Promise.withResolvers<typeof quote[]>()
  highlights.list.mockReturnValueOnce(body.promise)
  const late = repo.list()
  const edited = { ...quote, note: 'edited' }
  highlights.update.mockResolvedValueOnce(edited)
  await repo.update(quote.id, { note: 'edited' })
  highlights.list.mockResolvedValueOnce([edited])
  body.resolve([quote])
  await expect(late).resolves.toMatchObject([edited])
  expect(await offlineService.getHighlights(10)).toMatchObject([edited])
})
