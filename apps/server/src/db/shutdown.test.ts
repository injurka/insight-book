import { unlinkSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createClient } from '@libsql/client'
import { expect, it, spyOn } from 'bun:test'
import { closeDatabase } from './shutdown'

async function openFile() {
  const dir = await mkdtemp(path.join(tmpdir(), 'insight-close-'))
  const file = path.join(dir, 'test.sqlite')
  const url = `file:${file}`
  const client = createClient({ url })
  await client.execute('PRAGMA journal_mode = WAL')
  await client.execute('CREATE TABLE saved (id INTEGER PRIMARY KEY)')
  await client.execute('INSERT INTO saved VALUES (42)')
  // Parallel reads open additional libSQL connections even after both finish.
  await Promise.all([client.execute('SELECT * FROM saved'), client.execute('SELECT * FROM saved')])

  return {
    client,
    file,
    url,
    async cleanup() {
      client.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

it('checkpoints a pooled database and switches back to DELETE after simultaneous reads', async () => {
  const { client, url, file, cleanup } = await openFile()

  try {
    await closeDatabase(client, url, 'test')
    expect(client.closed).toBe(true)
    const snapshot = `${file}.copy`
    await Bun.write(snapshot, Bun.file(file))
    const restored = createClient({ url: `file:${snapshot}` })

    try {
      expect((await restored.execute('PRAGMA journal_mode')).rows[0].journal_mode).toBe('delete')
      expect((await restored.execute('SELECT * FROM saved')).rows[0].id).toBe(42)
    }
    finally {
      restored.close()
    }
  }
  finally {
    await cleanup()
  }
})

it('reports a busy database held by an independent connection', async () => {
  const { client, url, cleanup } = await openFile()
  const reader = createClient({ url })

  try {
    await reader.execute('SELECT * FROM saved')
    await expect(closeDatabase(client, url, 'test')).rejects.toMatchObject({ code: 'SQLITE_BUSY' })
    expect(client.closed).toBe(true)
    expect((await reader.execute('SELECT * FROM saved')).rows[0].id).toBe(42)
  }
  finally {
    reader.close()
    await cleanup()
  }
})

it('does not retry a blocked WAL checkpoint', async () => {
  const { client, url, cleanup } = await openFile()
  const writer = createClient({ url })
  const transaction = await writer.transaction('write')

  try {
    await expect(closeDatabase(client, url, 'test')).rejects.toThrow('SQLite WAL checkpoint did not complete')
    expect(client.closed).toBe(true)
  }
  finally {
    await transaction.rollback()
    writer.close()
    await cleanup()
  }
})

it('never recreates a database removed after the pool closed', async () => {
  const { client, url, file, cleanup } = await openFile()
  const close = client.close.bind(client)
  const closing = spyOn(client, 'close').mockImplementation(() => {
    close()
    unlinkSync(file)
  })

  try {
    await expect(closeDatabase(client, url, 'test')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(client.closed).toBe(true)
    expect(await Bun.file(file).exists()).toBe(false)
  }
  finally {
    closing.mockRestore()
    await cleanup()
  }
})

it('closes in-memory databases without requiring a file journal', async () => {
  for (const url of [':memory:', 'file::memory:']) {
    const client = createClient({ url })
    await closeDatabase(client, url, 'test')
    expect(client.closed).toBe(true)
  }
})
