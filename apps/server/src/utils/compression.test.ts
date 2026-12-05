import { expect, it } from 'bun:test'
import { compressData, decompressData } from './compression'

it('round-trips Unicode strings and bytes through Zstandard', () => {
  const text = 'Ёжик читает 中文 📖'
  expect(decompressData(compressData(text))).toBe(text)
  expect(decompressData(new Uint8Array(compressData(Buffer.from(text))))).toBe(text)
})

it('reads legacy plain text and empty cache values', () => {
  expect(decompressData('legacy JSON')).toBe('legacy JSON')
  expect(decompressData(null)).toBe('')
  expect(decompressData(undefined)).toBe('')
  expect(decompressData(new Uint8Array())).toBe('')
})

it('reports invalid compressed data as an error', () => {
  expect(() => decompressData(Buffer.from('invalid'))).toThrow('Failed to decompress cached data (7 bytes)')
})
