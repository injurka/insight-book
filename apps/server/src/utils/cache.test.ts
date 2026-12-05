import { expect, it } from 'bun:test'
import { Elysia } from 'elysia'
import { cachePlugin } from './cache'

it('sets the route cache policy and leaves unconfigured routes without a policy', async () => {
  const app = new Elysia().use(cachePlugin).get('/catalog', () => 'catalog', { cache: 'shortPublic' }).get('/account', () => 'account', { cache: 'shortPrivate' }).get('/other', () => 'other')

  const [catalog, account, other] = await Promise.all(['/catalog', '/account', '/other'].map(path => app.handle(new Request(`http://localhost${path}`))))
  expect(catalog.headers.get('Cache-Control')).toBe('public, max-age=30, stale-while-revalidate=120')
  expect(account.headers.get('Cache-Control')).toBe('private, no-cache, no-store, must-revalidate')
  expect(other.headers.get('Cache-Control')).toBeNull()
})
