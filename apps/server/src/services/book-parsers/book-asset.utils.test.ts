import { expect, it, spyOn } from 'bun:test'
import sharp from 'sharp'
import { storageService } from '../storage.service'
import {
  deriveBookAssetDir,
  extractDataUriImagesFromPages,
  getBookAssetFolder,
  rewriteBookAssetPlaceholders,
  signBookAssetsInHtml,
  signBookAssetUrl,
  verifyBookAssetSignature,
} from './book-asset.utils'

it('derives non-colliding asset directories and safe folders', () => {
  expect(deriveBookAssetDir('/uploads/books/abc-123.epub')).toEqual({
    assetDir: '/uploads/books/abc-123',
    folderName: 'abc-123',
  })
  expect(deriveBookAssetDir('/uploads/books/abc-123')).toEqual({
    assetDir: '/uploads/books/abc-123_assets',
    folderName: 'abc-123_assets',
  })
  expect(getBookAssetFolder({ id: 7, filePath: '/uploads/books/abc-123' })).toBe('abc-123')
  expect(getBookAssetFolder({ id: 7, filePath: '' })).toBe('book-7')
})

it('signs and verifies book asset URLs while preventing cross-book signing', () => {
  const now = 1_800_000_000
  const signed = signBookAssetUrl(
    42,
    '0123456789abcdef.webp',
    3600,
    now,
  )
  const parsedUrl = new URL(signed, 'http://localhost')
  const exp = parsedUrl.searchParams.get('exp') || undefined
  const sig = parsedUrl.searchParams.get('sig') || undefined

  expect(verifyBookAssetSignature(
    42,
    '0123456789abcdef.webp',
    exp,
    sig,
    now + 100,
  )).toBe(true)
  expect(verifyBookAssetSignature(
    42,
    '0123456789abcdef.webp',
    exp,
    sig,
    now + 3601,
  )).toBe(false)
  expect(verifyBookAssetSignature(
    99,
    '0123456789abcdef.webp',
    exp,
    sig,
    now + 100,
  )).toBe(false)
  expect(verifyBookAssetSignature(
    42,
    'fedcba9876543210.webp',
    exp,
    sig,
    now + 100,
  )).toBe(false)

  const html = `<p><img src="/api/books/42/assets/0123456789abcdef.webp" /><img src="/api/books/99/assets/0123456789abcdef.webp" /></p>`
  const signedHtml = signBookAssetsInHtml(
    html,
    42,
    3600,
    now,
  )

  expect(signedHtml).toContain('/api/books/42/assets/0123456789abcdef.webp?exp=')
  // Must NOT sign references to another book's private assets
  expect(signedHtml).toContain('src="/api/books/99/assets/0123456789abcdef.webp"')
})

it('extracts base64 data:image URIs into WebP storage assets and deduplicates repeats', async () => {
  const pngBuffer = await sharp({
    create: { width: 4, height: 4, channels: 3, background: { r: 120, g: 180, b: 240 } },
  }).png().toBuffer()
  const dataUri = `data:image/png;base64,${pngBuffer.toString('base64')}`
  const uploadedKeys: string[] = []

  const uploadSpy = spyOn(storageService, 'uploadFile').mockImplementation(async (key) => {
    uploadedKeys.push(key)

    return `/api/uploads/${key}`
  })

  try {
    const pages = [
      `<p>First <img src="${dataUri}" /></p>`,
      `<p>Duplicate <img src="${dataUri}" /></p>`,
    ]
    const { pages: extracted, extractedCount } = await extractDataUriImagesFromPages(pages, 'book-folder-1')
    expect(extractedCount).toBe(1)
    expect(uploadedKeys).toHaveLength(1)
    expect(uploadedKeys[0]).toMatch(/^books\/book-folder-1\/images\/[a-f0-9]{16}\.webp$/)

    const rewritten = rewriteBookAssetPlaceholders(extracted, 55)
    expect(rewritten[0]).toMatch(/\/api\/books\/55\/assets\/[a-f0-9]{16}\.webp/)
    expect(rewritten[0]).not.toContain('data:image/')
    expect(rewritten[1]).not.toContain('data:image/')
  }
  finally {
    uploadSpy.mockRestore()
  }
})
