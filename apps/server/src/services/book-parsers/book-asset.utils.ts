import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import path from 'node:path'
import sharp from 'sharp'
import { JWT_SECRET } from '../../config'
import { logger } from '../../utils/logger'
import { storageService } from '../storage.service'

const BOOK_ASSET_PLACEHOLDER_RE = /\{\{BOOK_ASSET:([a-f0-9]{16}\.webp)\}\}/g
const DATA_IMAGE_URI_RE = /data:image\/(?:png|jpe?g|webp|gif|bmp|tiff|avif);base64,([A-Z0-9+/=\s]+)/gi
const MAX_BOOK_IMAGE_RAW_BYTES = 20 * 1024 * 1024 // 20 MB

/**
 * 48h TTL ensures signed URLs stay valid well beyond the 24h `dayPrivate`
 * browser cache profile on GET /api/books/:id/page/:pageNum.
 */
export const DEFAULT_BOOK_ASSET_TTL_SECONDS = 48 * 60 * 60

export function deriveBookAssetDir(filePath: string): { assetDir: string, folderName: string } {
  const parsed = path.parse(filePath)
  const folderName = parsed.ext ? parsed.name : `${parsed.name}_assets`

  return {
    assetDir: path.join(parsed.dir, folderName),
    folderName,
  }
}

export function getBookAssetFolder(book: { id: number, filePath?: string | null }): string {
  const base = book.filePath ? path.basename(book.filePath) : ''

  if (base && base !== '.' && base !== '..' && !base.includes('/') && !base.includes('\\') && !base.includes('\0')) {
    return base
  }

  return `book-${book.id}`
}

export async function storeBookImageAsset(folderName: string, rawBuffer: Buffer, cache?: Map<string, string>): Promise<string | null> {
  if (!rawBuffer || rawBuffer.byteLength === 0 || rawBuffer.byteLength > MAX_BOOK_IMAGE_RAW_BYTES) {
    return null
  }

  const hash = createHash('sha256').update(rawBuffer).digest('hex').slice(0, 16)
  const cached = cache?.get(hash)

  if (cached) {
    return cached
  }

  const filename = `${hash}.webp`

  try {
    const webpBuffer = await sharp(rawBuffer, { failOn: 'none', limitInputPixels: 40_000_000 })
      .rotate()
      .resize({
        width: 1800,
        height: 2400,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 82 })
      .toBuffer()

    await storageService.uploadFile(`books/${folderName}/images/${filename}`, webpBuffer, 'image/webp')
    const placeholder = `{{BOOK_ASSET:${filename}}}`
    cache?.set(hash, placeholder)

    return placeholder
  }
  catch (err) {
    logger.warn({ err, folderName }, '[BookAssets] Failed to optimize embedded book image; skipping asset extraction')

    return null
  }
}

export async function extractDataUriImagesFromPages(pages: string[], folderName: string, cache = new Map<string, string>()): Promise<{ pages: string[], extractedCount: number }> {
  const uniqueMatches = new Map<string, string>()

  for (const page of pages) {
    if (!page.includes('data:image/'))
      continue

    DATA_IMAGE_URI_RE.lastIndex = 0
    let match = DATA_IMAGE_URI_RE.exec(page)

    while (match !== null) {
      const fullUri = match[0]

      if (!uniqueMatches.has(fullUri)) {
        uniqueMatches.set(fullUri, match[1])
      }

      match = DATA_IMAGE_URI_RE.exec(page)
    }
  }

  if (uniqueMatches.size === 0) {
    return { pages, extractedCount: 0 }
  }

  const replacements = new Map<string, string>()
  let extractedCount = 0

  for (const [fullUri, base64Payload] of uniqueMatches) {
    const rawBuffer = Buffer.from(base64Payload.replace(/\s+/g, ''), 'base64')
    const placeholder = await storeBookImageAsset(folderName, rawBuffer, cache)

    if (placeholder) {
      replacements.set(fullUri, placeholder)
      extractedCount++
    }
  }

  if (replacements.size === 0) {
    return { pages, extractedCount: 0 }
  }

  const updatedPages = pages.map((page) => {
    if (!page.includes('data:image/'))
      return page

    return page.replace(DATA_IMAGE_URI_RE, fullUri => replacements.get(fullUri) ?? fullUri)
  })

  return { pages: updatedPages, extractedCount }
}

export function rewriteBookAssetPlaceholders(pages: string[], bookId: number): string[] {
  return pages.map((page) => {
    if (!page.includes('{{BOOK_ASSET:'))
      return page

    return page.replace(BOOK_ASSET_PLACEHOLDER_RE, (_, filename: string) => `/api/books/${bookId}/assets/${filename}`)
  })
}

function computeAssetSignature(bookId: number, filename: string, exp: number): string {
  return createHmac('sha256', JWT_SECRET)
    .update(`book-asset:${bookId}:${filename}:${exp}`)
    .digest('base64url')
}

export function signBookAssetUrl(
  bookId: number,
  filename: string,
  ttlSeconds = DEFAULT_BOOK_ASSET_TTL_SECONDS,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const exp = nowSeconds + ttlSeconds
  const sig = computeAssetSignature(bookId, filename, exp)

  return `/api/books/${bookId}/assets/${filename}?exp=${exp}&sig=${sig}`
}

export function verifyBookAssetSignature(
  bookId: number,
  filename: string,
  expRaw: string | undefined,
  sig: string | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!expRaw || !sig || !/^\d+$/.test(expRaw)) {
    return false
  }

  const exp = Number(expRaw)

  if (!Number.isSafeInteger(exp) || exp < nowSeconds) {
    return false
  }

  const expected = computeAssetSignature(bookId, filename, exp)
  const expectedBuf = Buffer.from(expected, 'utf8')
  const providedBuf = Buffer.from(sig, 'utf8')

  if (expectedBuf.length !== providedBuf.length) {
    return false
  }

  return timingSafeEqual(expectedBuf, providedBuf)
}

export function signBookAssetsInHtml(
  html: string,
  bookId: number,
  ttlSeconds = DEFAULT_BOOK_ASSET_TTL_SECONDS,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const prefix = `/api/books/${bookId}/assets/`

  if (!html.includes(prefix)) {
    return html
  }

  const assetRe = new RegExp(`/api/books/${bookId}/assets/([a-f0-9]{16}\\.webp)(?!\\?exp=)`, 'g')

  return html.replace(assetRe, (_, filename: string) => signBookAssetUrl(
    bookId,
    filename,
    ttlSeconds,
    nowSeconds,
  ))
}
