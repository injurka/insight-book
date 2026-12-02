import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { UpdateBookSchema } from '@injurka/insight-book-contracts'
import { describe, expect, it } from 'bun:test'
import { Elysia } from 'elysia'
import { uploadsController } from '../controllers/book.controller'
import { decompressPalmDocLz77 } from '../services/book-parsers/mobi.service'
import { sanitizeDownloadFilename, validateRelativePluginAssetPath } from '../services/catalog-plugin.service'
import { LocalStorageService, resolveSafeStoragePath } from '../services/storage.service'
import { isSafePublicImageFilename } from './image-upload'
import { assertSafeOutboundUrl, isPrivateOrReservedIp } from './outbound-url'
import { getClientIp, setRequestRemoteIp } from './rate-limit'

describe('Stage 1 Security Hardening', () => {
  describe('LocalStorageService path traversal & recursive listing', () => {
    it('blocks path traversal, backslashes, null bytes, and root escapes', () => {
      const root = '/tmp/insight-uploads'
      expect(() => resolveSafeStoragePath(root, '../configs/ai-config.json')).toThrow()
      expect(() => resolveSafeStoragePath(root, 'covers/../../etc/passwd')).toThrow()
      expect(() => resolveSafeStoragePath(root, 'covers\\..\\secret.txt')).toThrow()
      expect(() => resolveSafeStoragePath(root, 'covers/a\0.png')).toThrow()
      expect(() => resolveSafeStoragePath(root, '/')).toThrow()
      expect(resolveSafeStoragePath(root, 'covers/book_1.webp')).toBe(path.join(root, 'covers', 'book_1.webp'))
    })

    it('recursively lists nested files inside books/ and dumps/', async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'insight-storage-test-'))

      try {
        const storage = new LocalStorageService(tmpDir)
        await storage.uploadFile('books/manga-1/page_1.webp', Buffer.from('p1'))
        await storage.uploadFile('books/manga-1/ch2/page_2.webp', Buffer.from('p2'))
        const files = (await storage.listFilesInFolder('books/')).sort()
        expect(files).toEqual(['books/manga-1/ch2/page_2.webp', 'books/manga-1/page_1.webp'])
      }
      finally {
        await fs.rm(tmpDir, { recursive: true, force: true })
      }
    })
  })

  describe('Uploads route access control', () => {
    it('blocks unauthenticated access to /api/uploads/books/*, dumps/*, plugins/*, and html files', async () => {
      const app = new Elysia().use(uploadsController)

      for (const blockedPath of [
        '/api/uploads/books/secret.epub',
        '/api/uploads/dumps/2026-01-01/db/insight-book.sqlite',
        '/api/uploads/plugins/demo/1.0.0/remoteEntry.js',
        '/api/uploads/covers/xss.html',
        '/api/uploads/covers/..%2Fsecret.png',
      ]) {
        const res = await app.handle(new Request(`http://localhost${blockedPath}`))
        expect(res.status).toBe(404)
      }
    })

    it('validates public image filenames strictly', () => {
      expect(isSafePublicImageFilename('123_cover.webp')).toBe(true)
      expect(isSafePublicImageFilename('123_avatar.png')).toBe(true)
      expect(isSafePublicImageFilename('evil.html')).toBe(false)
      expect(isSafePublicImageFilename('evil.svg')).toBe(false)
      expect(isSafePublicImageFilename('../secret.png')).toBe(false)
      expect(isSafePublicImageFilename('sub/cover.jpg')).toBe(false)
    })
  })

  describe('Outbound SSRF protection', () => {
    it('detects private, loopback, link-local, and IPv4-mapped IPv6 ranges', () => {
      for (const ip of [
        '127.0.0.1',
        '10.0.0.1',
        '172.16.5.1',
        '192.168.1.10',
        '169.254.169.254',
        '100.64.0.1',
        '::1',
        'fc00::1',
        'fe80::1',
        '::ffff:127.0.0.1',
        '::ffff:169.254.169.254',
      ]) {
        expect(isPrivateOrReservedIp(ip)).toBe(true)
      }

      expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false)
      expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false)
    })

    it('blocks internal hosts, metadata endpoints, credentials, and non-HTTP schemes', async () => {
      for (const badUrl of [
        'http://127.0.0.1:11434/v1',
        'http://localhost:4445/api/admin',
        'http://169.254.169.254/latest/meta-data/',
        'http://10.0.0.5:8080/v1',
        'http://[::1]:8000/v1',
        'https://user:pass@example.com/v1',
        'file:///etc/passwd',
      ]) {
        await expect(assertSafeOutboundUrl(badUrl)).rejects.toThrow()
      }
    })
  })

  describe('Plugin manifest asset validation & filename sanitization', () => {
    it('rejects external URLs, data URIs, and traversal in entryUrl/styleUrl', () => {
      expect(validateRelativePluginAssetPath('./remoteEntry.js', 'entryUrl')).toBe('remoteEntry.js')
      expect(validateRelativePluginAssetPath('assets/style.css', 'styleUrl')).toBe('assets/style.css')

      for (const bad of [
        'https://evil.example/remoteEntry.js',
        '//evil.example/remoteEntry.js',
        'data:text/javascript,alert(1)',
        '/etc/passwd',
        '../other/remoteEntry.js',
      ]) {
        expect(() => validateRelativePluginAssetPath(bad, 'entryUrl')).toThrow()
      }

      expect(sanitizeDownloadFilename('my-plugin-v1.0.0"\r\n.zip')).toBe('my-plugin-v1.0.0___.zip')
    })
  })

  describe('Mass assignment, decompression bombs & proxy IP extraction', () => {
    it('strips isPublic/coverUrl and forbids self-publishing via UpdateBookSchema', () => {
      const parsed = UpdateBookSchema.parse({
        title: 'Safe',
        isPublic: true,
        coverUrl: '/api/uploads/covers/victim.jpg',
        publicStatus: 'pending',
      })
      expect('isPublic' in parsed).toBe(false)
      expect('coverUrl' in parsed).toBe(false)
      expect(parsed.publicStatus).toBe('pending')

      expect(() => UpdateBookSchema.parse({ publicStatus: 'public' })).toThrow()
    })

    it('uses rightmost X-Forwarded-For hop instead of spoofable leftmost header', () => {
      const req = new Request('http://localhost/api/auth/login', {
        headers: { 'X-Forwarded-For': '1.2.3.4, 203.0.113.9' },
      })
      setRequestRemoteIp(req, '172.18.0.2')
      expect(getClientIp(req)).toBe('203.0.113.9')

      const directReq = new Request('http://localhost/api/auth/login', {
        headers: { 'X-Forwarded-For': '1.2.3.4' },
      })
      setRequestRemoteIp(directReq, '198.51.100.7')
      expect(getClientIp(directReq)).toBe('198.51.100.7')
    })

    it('rejects oversized MOBI PalmDOC LZ77 decompression bombs', () => {
      // Seed 1 literal byte then repeat backreference (dist=1, len=10) 100 times -> 1001 bytes > limit 64
      const bomb = new Uint8Array(1 + 2 * 100)
      bomb[0] = 0x41 // 'A'

      for (let i = 0; i < 100; i++) {
        // dist=1 (0x0001 << 3 = 0x0008), len=10 (7+3 -> low 3 bits = 7) => 0x800F
        bomb[1 + i * 2] = 0x80
        bomb[2 + i * 2] = 0x0F
      }

      expect(() => decompressPalmDocLz77(bomb, 64)).toThrow('MOBI record exceeds maximum decompressed size')
    })
  })
})
