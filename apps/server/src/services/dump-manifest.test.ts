import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'bun:test'
import { catalogDumpDatabase, dumpManifestName, isVersionedDumpPrefix, mainDumpDatabase, readDumpManifest } from './dump-manifest'
import { LocalStorageService } from './storage.service'

const prefix = 'dumps/fixture-v1-b69ba019-4f06-4a2d-b1ab-f7d8eca2a691'
let directory: string
let storage: LocalStorageService

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'ib-dump-manifest-'))
  storage = new LocalStorageService(directory)
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

it('recognizes versioned snapshots and reads their listing with either prefix format', async () => {
  const files = [mainDumpDatabase, catalogDumpDatabase, 'uploads/books/42/illustration.webp', 'uploads/covers/42.webp', 'uploads/plugins/reader/v1/remoteEntry.js']
  await storage.uploadFile(`${prefix}/${dumpManifestName}`, Buffer.from(JSON.stringify({ version: 1, files })))

  expect(isVersionedDumpPrefix(prefix)).toBe(true)
  expect(isVersionedDumpPrefix(`${prefix}/`)).toBe(true)
  expect(isVersionedDumpPrefix('dumps/legacy')).toBe(false)
  expect(await readDumpManifest(storage, prefix)).toEqual(files)
  expect(await readDumpManifest(storage, `${prefix}/`)).toEqual(files)
})

it('reports a missing manifest', async () => {
  expect(await readDumpManifest(storage, prefix)).toBeNull()
})

it.each([
  ['invalid JSON', '{'],
  ['an unsupported version', JSON.stringify({ version: 2, files: [mainDumpDatabase] })],
  ['a snapshot without its DB', JSON.stringify({ version: 1, files: [catalogDumpDatabase], databases: { main: 'snapshot', catalog: 'snapshot' } })],
  ['an empty list', JSON.stringify({ version: 1, files: [] })],
  ['duplicate entries', JSON.stringify({ version: 1, files: [mainDumpDatabase, mainDumpDatabase] })],
  ['a file outside backup directories', JSON.stringify({ version: 1, files: ['uploads/unknown/plugin.zip'] })],
  ['a directory entry', JSON.stringify({ version: 1, files: ['uploads/books/42/'] })],
])('rejects a manifest containing %s', async (_title, json) => {
  await storage.uploadFile(`${prefix}/${dumpManifestName}`, Buffer.from(json))
  expect(await readDumpManifest(storage, prefix)).toBeNull()
})
