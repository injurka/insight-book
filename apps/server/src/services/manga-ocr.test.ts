import { expect, it } from 'bun:test'
import { mangaOcrVersion } from '../utils/manga-ocr-version'
import { scaleOcrBlocks } from './manga-ocr'

it('scales both axes from actual OCR bytes and clips boxes to the source page', () => {
  const block = {
    id: 1,
    text: '你好',
    x: 133.5,
    y: 2000,
    w: 200,
    h: 800,
  }
  const [center, edge, outside, plain] = scaleOcrBlocks([
    block,
    {
      ...block,
      x: -5,
      y: -10,
      w: 272,
      h: 4010,
    },
    { ...block, x: 350 },
    { ...block, w: 0, h: 0 },
  ], { width: 267, height: 4000 }, { imageWidth: 1000, imageHeight: 15000 })
  expect(center).toMatchObject({ x: 500, y: 7500, w: 500, h: 3000 })
  expect(edge).toMatchObject({ x: 0, y: 0, w: 1000, h: 15000 })

  for (const result of [outside, plain]) {
    expect(result).toMatchObject({
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      text: '你好',
    })
  }
})

it('invalidates persisted OCR when either model, language or text direction changes', () => {
  const book = { language: 'ja', textDirection: 'rtl' }
  const config = { model: 'layout', refinementModel: 'refine' }
  const version = mangaOcrVersion(book, config)
  expect(mangaOcrVersion({ ...book, language: 'zh' }, config)).not.toBe(version)
  expect(mangaOcrVersion({ ...book, textDirection: null }, config)).not.toBe(version)
  expect(mangaOcrVersion(book, { ...config, model: 'new' })).not.toBe(version)
  expect(mangaOcrVersion(book, { ...config, refinementModel: 'new' })).not.toBe(version)
})
