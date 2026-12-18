import { expect, it } from 'vitest'
import { AppRouteNames } from '../constants/routes'
import { bookQuery, resumeBook, resumeOAuthBook, saveOAuthBook } from './book-navigation'

it('resumes a validated reader target once across web OAuth', () => {
  const query = { bookId: '37', page: '12' }
  saveOAuthBook({ ...query, redirect: 'https://example.org' })
  expect(resumeOAuthBook()).toEqual({ name: AppRouteNames.Reader, query })
  expect(resumeOAuthBook()).toEqual({ name: AppRouteNames.Home })
})

it('preserves direct book links but rejects invalid coordinates', () => {
  const target = bookQuery({ name: AppRouteNames.BookInfo, params: { id: '7' }, query: {} })
  expect(resumeBook(target)).toEqual({ name: AppRouteNames.BookInfo, params: { id: '7' } })

  for (const bookId of ['0', '1.1', '-1', '//example.org', ['12'], '9007199254740992'])
    expect(resumeBook({ bookId })).toEqual({ name: AppRouteNames.Home })
})
