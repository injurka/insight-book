import { expect, it, spyOn } from 'bun:test'
import { bookRepository } from '../repositories/book.repository'
import { mangaOcrVersion } from '../utils/manga-ocr-version'
import { bookService } from './book.service'
import { parseDeviceOcr, scaleOcrBlocks } from './manga-ocr'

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

it('allows regular OCR for the owner but reserves forced refresh for admins with access', async () => {
  const book = {
    userId: 2,
    type: 'manga',
    language: 'ja',
    textDirection: null,
    isPublic: false,
    totalPages: 1,
  }
  const access = spyOn(bookRepository, 'getBookForPage').mockResolvedValue(book)
  const role = spyOn(bookRepository, 'getUserRole').mockResolvedValue({ role: 'user' })
  const page = spyOn(bookRepository, 'getMangaPage').mockResolvedValueOnce({
    id: 1,
    bookId: 1,
    pageNum: 1,
    imageUrl: '/page.png',
    imageWidth: 800,
    imageHeight: 1200,
    ocrData: '[]',
    ocrVersion: mangaOcrVersion(book, {}),
    ocrRevision: null,
  }).mockResolvedValue(undefined)
  const recognize = (id: number, refresh: boolean) => bookService.getMangaOcr(
    1,
    1,
    id,
    { url: '' },
    refresh,
  )

  try {
    await expect(recognize(2, true)).rejects.toMatchObject({ statusCode: 403, code: 'ADMIN_ONLY' })
    expect(page).not.toHaveBeenCalled()
    await expect(recognize(2, false)).resolves.toMatchObject({ ocrBlocks: [] })
    expect(page).toHaveBeenCalledTimes(1)

    role.mockResolvedValue({ role: 'admin' })
    await expect(recognize(1, true)).rejects.toMatchObject({ statusCode: 404 })
    expect(page).toHaveBeenCalledTimes(1)
    access.mockResolvedValue({ ...book, isPublic: true })
    await expect(recognize(1, true)).rejects.toMatchObject({ statusCode: 404 })
    expect(page).toHaveBeenCalledTimes(2)
  }
  finally {
    access.mockRestore()
    role.mockRestore()
    page.mockRestore()
  }
})

it('accepts empty OCR and scales validated normalized boxes to page pixels without trusting markup', () => {
  const page = { imageWidth: 1998, imageHeight: 2997 }
  const parse = (box: number[]) => parseDeviceOcr(JSON.stringify([{ text: '书', html: '<b>', box }]), page)
  expect(parseDeviceOcr('[]', page)).toEqual([])
  expect(parse([10, 20, 999, 300])).toEqual([{
    id: 0,
    text: '书',
    x: 20,
    y: 60,
    w: 1978,
    h: 840,
  }])
  expect(() => parse([10, 0, 0, 50])).toThrow()
  expect(() => parse([0, 0, 999, 1000])).toThrow()
  expect(() => parse([0, 0, 100])).toThrow()
  expect(() => parseDeviceOcr('bad', page)).toThrow()
})
