import { expect, it } from 'bun:test'
import sharp from 'sharp'
import { isSafePublicImageFilename, sanitizeImageUpload } from './image-upload'

it('validates public image filenames strictly', () => {
  expect(isSafePublicImageFilename('123_cover.webp')).toBe(true)
  expect(isSafePublicImageFilename('123_avatar.png')).toBe(true)
  expect(isSafePublicImageFilename('evil.html')).toBe(false)
  expect(isSafePublicImageFilename('evil.svg')).toBe(false)
  expect(isSafePublicImageFilename('../secret.png')).toBe(false)
  expect(isSafePublicImageFilename('sub/cover.jpg')).toBe(false)
})

it('converts uploads to WebP and fits them within the requested dimensions', async () => {
  const png = await sharp({
    create: { width: 40, height: 20, channels: 3, background: '#442299' },
  }).png().toBuffer()
  const file = new File([new Uint8Array(png)], 'cover.png', { type: 'image/png' })

  const result = await sanitizeImageUpload(file, { maxWidth: 10, maxHeight: 10 })

  expect(result).toMatchObject({ ext: '.webp', contentType: 'image/webp' })
  expect(await sharp(result.buffer).metadata()).toMatchObject({ format: 'webp', width: 10, height: 5 })
})

it.each([
  ['empty upload', new Uint8Array(), 400],
  ['invalid image', new TextEncoder().encode('not an image'), 400],
  ['oversized upload', new Uint8Array(5 * 1024 * 1024 + 1), 413],
] as const)('rejects %s', async (_description, bytes, statusCode) => {
  const file = new File([bytes], 'cover.png', { type: 'image/png' })

  await expect(sanitizeImageUpload(file, { maxWidth: 10, maxHeight: 10 }))
    .rejects
    .toMatchObject({ statusCode })
})
