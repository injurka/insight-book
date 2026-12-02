import sharp from 'sharp'
import { ERROR_CODES } from '../constants/error-codes'
import { AppError } from './errors'

const MAX_PUBLIC_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MB
const PUBLIC_IMAGE_FILENAME_RE = /^[\w.-]+\.(?:webp|png|jpe?g|gif|avif)$/i

export const PUBLIC_MEDIA_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': 'default-src \'none\'',
} as const

export function isSafePublicImageFilename(filename: string): boolean {
  if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\') || filename.includes('\0'))
    return false

  return PUBLIC_IMAGE_FILENAME_RE.test(filename)
}

export async function sanitizeImageUpload(file: File, options: { maxWidth: number, maxHeight: number }): Promise<{ buffer: Buffer, ext: '.webp', contentType: 'image/webp' }> {
  if (!file || file.size === 0) {
    throw new AppError(400, ERROR_CODES.BOOK.FILE_REQUIRED, 'Image file is required')
  }

  if (file.size > MAX_PUBLIC_IMAGE_BYTES) {
    throw new AppError(413, ERROR_CODES.SYSTEM.VALIDATION_ERROR, 'Image exceeds maximum size of 5 MB')
  }

  const rawBuffer = Buffer.from(await file.arrayBuffer())

  try {
    const sanitizedBuffer = await sharp(rawBuffer, { failOn: 'error', limitInputPixels: 40_000_000 })
      .rotate()
      .resize({
        width: options.maxWidth,
        height: options.maxHeight,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .toBuffer()

    return {
      buffer: sanitizedBuffer,
      ext: '.webp',
      contentType: 'image/webp',
    }
  }
  catch {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, 'Invalid or unsupported image file')
  }
}
