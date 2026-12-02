import { expect, it } from 'vitest'
import 'fake-indexeddb/auto'

const { InsightBookOfflineDB } = await import('./offline-db')

async function seedOldStore(database: string, store: string, rows: [string, unknown][]): Promise<void> {
  const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(database, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(store)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = legacy.transaction(store, 'readwrite')

      for (const [key, value] of rows)
        transaction.objectStore(store).put(value, key)

      transaction.onabort = () => reject(transaction.error)
      transaction.oncomplete = () => resolve()
    })
  }
  finally {
    legacy.close()
  }
}

it('imports old pages, media, fonts and plugins once without replacing newer data or sharing user records', async () => {
  const name = 'legacy-upgrade-test'
  const firstVersion = new InsightBookOfflineDB(name)
  await firstVersion.open()
  const currentPage = {
    bookId: 37,
    pageNum: 1,
    content: 'Newer page',
    html: 'Newer page',
    type: 'text',
  } as const
  await firstVersion.bookPages.put({
    scope: 'u1',
    bookId: 37,
    pageNum: 1,
    payload: currentPage,
    sizeBytes: 10,
    updatedAt: 9,
    accessedAt: 9,
  })
  await firstVersion.outboxMutations.add({
    scope: 'u1',
    type: 'book.progress',
    dedupeKey: 'book.progress:37',
    payload: { bookId: 37, data: { currentPage: 2 } },
    status: 'pending',
    attempts: 0,
    nextRetryAt: 0,
    createdAt: 1,
    updatedAt: 1,
  })
  // Simulate records already in Dexie from before the importer was introduced.
  await firstVersion.cacheImports.clear()
  firstVersion.close()

  const font = Uint8Array.of(4, 5, 6).buffer
  const pages: [string, unknown][] = Array.from({ length: 40 }, (_, index) => [
    `u1_book_37_page_${index + 1}`,
    { ...currentPage, pageNum: index + 1, content: `Legacy page ${index + 1}` },
  ])
  await seedOldStore('InsightBook', 'offline_cache', [
    ...pages,
    ['u2_book_37_page_1', { ...currentPage, content: 'Second user' }],
    ['book_37_page_1', { ...currentPage, content: 'Unscoped page' }],
    ['u1_cover_37', { __local_forage_encoded_blob: true, data: 'AQID', type: 'image/png' }],
    ['user_font_Example', font],
  ])
  await seedOldStore('insight_book_plugins', 'cached_plugins', [
    ['example', {
      pluginId: 'example',
      manifestUrl: '/manifest.json',
      manifest: { id: 'example' },
      remoteEntryUrl: '/entry.js',
      updatedAt: 1,
    }],
  ])

  const upgraded = new InsightBookOfflineDB(name)

  try {
    expect((await upgraded.bookPages.get(['u1', 37, 1]))?.payload).toEqual(currentPage)
    expect((await upgraded.bookPages.get(['u2', 37, 1]))?.payload.content).toBe('Second user')
    expect((await upgraded.bookPages.get(['u1', 37, 40]))?.payload.content).toBe('Legacy page 40')
    expect(await upgraded.bookPages.count()).toBe(41)
    expect(await upgraded.outboxMutations.count()).toBe(1)
    expect((await upgraded.customFonts.get('Example'))?.buffer).toEqual(font)
    expect((await upgraded.cachedPlugins.get('example'))?.remoteEntryUrl).toBe('/entry.js')
    const cover = await upgraded.mediaBlobs.get(['u1', 'cover', 37, 'cover'])
    expect(cover?.data && new Uint8Array(cover.data)).toEqual(Uint8Array.of(1, 2, 3))

    await upgraded.customFonts.delete('Example')
    upgraded.close()
    await upgraded.open()
    expect(await upgraded.customFonts.get('Example')).toBeUndefined()
  }
  finally {
    await upgraded.delete()
  }
})
