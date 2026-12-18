import { createClient } from '@libsql/client'
import { expect, it, spyOn } from 'bun:test'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { db } from '../db'
import { backfillBookSearch } from '../db/book-search'
import * as schema from '../db/schema'
import { bookRepository } from './book.repository'

it('searches public authors and lists only public languages independently of the page', async () => {
  const client = createClient({ url: 'file::memory:' })
  const database = drizzle(client, { schema })
  const select = spyOn(db, 'select').mockImplementation(database.select.bind(database))
  const distinct = spyOn(db, 'selectDistinct').mockImplementation(database.selectDistinct.bind(database))

  try {
    await migrate(database, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname })
    await database.insert(schema.users).values({ id: 1, username: 'author', passwordHash: 'unused' })
    const base = { userId: 1, title: 'Преступление и наказание', author: 'Достоевский', isPublic: true }
    await database.insert(schema.books).values([
      { ...base, filePath: 'one', language: 'ja' },
      { ...base, filePath: 'two', language: 'en' },
      { ...base, filePath: 'private', language: 'ru', isPublic: false },
    ])
    await backfillBookSearch(database)
    const conditions = bookRepository.buildPublicConditions(null, 'достоевский', null)
    const count = (q: string) => bookRepository.countPublicBooks(bookRepository.buildPublicConditions(null, q, null))
    expect(await count('ПРЕСТУПЛЕНИЕ')).toBe(2)
    expect(await count('достоевскии\u0306')).toBe(2)
    expect(await count('%')).toBe(0)
    expect(await count('_')).toBe(0)
    expect(await bookRepository.countPublicBooks(conditions)).toBe(2)
    const first = await bookRepository.getPublicBooksBaseQuery(1, 1, conditions)
    const second = await bookRepository.getPublicBooksBaseQuery(2, 1, conditions)
    expect(first[0]?.book.id).not.toEqual(second[0]?.book.id)
    expect(await bookRepository.getPublicLanguages()).toEqual(['en', 'ja'])
  }
  finally {
    select.mockRestore()
    distinct.mockRestore()
    client.close()
  }
})

it('preserves independent progress fields and supports explicit clears', async () => {
  const client = createClient({ url: 'file::memory:' })
  const database = drizzle(client, { schema })
  const insert = spyOn(db, 'insert').mockImplementation(database.insert.bind(database))

  try {
    await migrate(database, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname })
    await database.insert(schema.users).values({ id: 1, username: 'reader', passwordHash: 'unused' })
    await database.insert(schema.books).values({ id: 1, userId: 1, title: 'Novel', filePath: 'one' })
    const settings = { isFavorite: true, collection: 'Favorites', status: 'have-read' }
    await bookRepository.upsertReadingProgress(1, 1, { currentPage: 3 })
    const read = () => database.select().from(schema.readingProgress).get()
    expect(await read()).toMatchObject({ currentPage: 3, isFavorite: false, status: 'reading' })
    await bookRepository.upsertReadingProgress(1, 1, settings)
    expect(await read()).toMatchObject({ ...settings, currentPage: 3 })
    await bookRepository.upsertReadingProgress(1, 1, { currentPage: 34 })
    expect(await read()).toMatchObject({ ...settings, currentPage: 34 })
    await bookRepository.upsertReadingProgress(1, 1, { isFavorite: false, collection: null })
    expect(await read()).toMatchObject({ currentPage: 34, isFavorite: false, collection: null, status: 'have-read' })
  }
  finally {
    insert.mockRestore()
    client.close()
  }
})
