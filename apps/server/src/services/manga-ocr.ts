import type { LlmConfig } from '../types'
import type { OcrBlock } from './ocr.service'
import sharp from 'sharp'
import { deviceOcrPrompt } from '../prompts'
import { AppError } from '../utils/errors'
import { recognizeMangaPage } from './ocr.service'
import { storageService } from './storage.service'

// The layout adapter uses pixels of the image sent to OCR. Refine in that
// coordinate system first. Persist boxes in the original page coordinate space.
export function scaleOcrBlocks(blocks: OcrBlock[], input: { width: number, height: number }, page: { imageWidth: number, imageHeight: number }) {
  const scaleX = page.imageWidth / input.width
  const scaleY = page.imageHeight / input.height

  return blocks.map((block) => {
    const x = Math.max(0, block.x * scaleX)
    const y = Math.max(0, block.y * scaleY)
    const w = Math.min(page.imageWidth, (block.x + block.w) * scaleX) - x
    const h = Math.min(page.imageHeight, (block.y + block.h) * scaleY) - y

    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) {
      return {
        ...block,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
      }
    }

    return {
      ...block,
      x,
      y,
      w,
      h,
    }
  })
}

export async function recognizeMangaImage(
  row: { imageUrl: string, imageWidth: number, imageHeight: number },
  userId: number,
  language: string,
  direction: string | null,
  config: LlmConfig,
) {
  const file = await storageService.getFile(row.imageUrl.replace(/^\/?(?:api\/)?uploads\//i, '').replace(/^\//, ''))

  if (!file)
    throw new Error('Manga image missing')

  const image = sharp(file.buffer)

  if (config.deviceGenerate) {
    const jpeg = await image.autoOrient().resize({ width: 3000, height: 4000, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer()

    if (jpeg.length > 6_000_000)
      throw new AppError(413, 'OCR_IMAGE_TOO_LARGE', 'Page too large for device OCR')

    const text = await config.deviceGenerate([
      { role: 'system', content: deviceOcrPrompt(language, direction) },
      { role: 'user', content: 'Extract the text in the original language.', jpegImages: [jpeg.toString('base64')] },
    ])

    return parseDeviceOcr(text, row)
  }

  const metadata = await image.metadata()
  const optimize = !['jpeg', 'png'].includes(metadata.format) || file.buffer.byteLength > 9.5 * 1024 * 1024 || (metadata.orientation ?? 1) !== 1
  const { data, info } = optimize
    ? await image.autoOrient().resize({ width: 3000, height: 4000, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer({ resolveWithObject: true })
    : { data: Buffer.from(file.buffer), info: metadata }

  const blocks = await recognizeMangaPage(
    userId,
    `data:image/${info.format};base64,${data.toString('base64')}`,
    language,
    direction || undefined,
    config,
  )

  return scaleOcrBlocks(blocks, info, row)
}

export function parseDeviceOcr(raw: string, page: { imageWidth: number, imageHeight: number }) {
  const invalid = new AppError(422, 'INVALID_OCR', 'Invalid text or coordinates')
  let data: unknown

  try {
    data = JSON.parse(raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, ''))
  }
  catch {
    throw invalid
  }

  if (!Array.isArray(data) || data.length > 300)
    throw invalid

  const blocks = data.map((item, id) => {
    if (typeof item?.text !== 'string' || !item.text.trim() || item.text.length > 4096 || !Array.isArray(item.box) || item.box.length !== 4)
      throw invalid

    const [x, y, right, bottom] = item.box

    if (!item.box.every(Number.isInteger) || x < 0 || y < 0 || right > 999 || bottom > 999 || right <= x || bottom <= y)
      throw invalid

    return {
      id,
      text: item.text.trim(),
      x,
      y,
      w: right - x,
      h: bottom - y,
    }
  })

  return scaleOcrBlocks(blocks, { width: 999, height: 999 }, page)
}
