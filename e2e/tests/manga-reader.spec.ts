import type { Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { expect, getAdminToken, test, trackUploadedBook } from '../fixtures'

const provider = `http://127.0.0.1:${process.env.E2E_PROVIDER_PORT || '4456'}`
const image = '.manga-image'
const bubble = '.ocr-bubble'

test.use({ hasTouch: true })

let auth: { Authorization: string }
test.beforeAll(async ({ request }) => {
  auth = { Authorization: `Bearer ${await getAdminToken(request)}` }
})

test.beforeEach(async ({ page }) => {
  const session = await page.request.post('/api/auth/session/upgrade', { headers: auth })
  await expect(session).toBeOK()
  await page.addInitScript(() => localStorage.setItem('insight_auth_active', '1'))
  await page.addInitScript(() => localStorage.setItem('global-auto-analyze-page', 'false'))
})

async function fixture(page: Page, name: string) {
  const response = await page.request.get(`${provider}/${name}`)
  expect(response.ok()).toBeTruthy()
  const mimeType = response.headers()['content-type']
  return { buffer: await response.body(), mimeType, name: `${name}.${mimeType.split('/')[1]}` }
}

async function manga(page: Page, pages: string[], replay = false, owner = auth) {
  const title = `Manga ${randomUUID()}`
  const create = () => page.request.post('/api/books/custom', {
    headers: { ...owner, 'Idempotency-Key': title.slice(6) },
    data: { title, type: 'manga', language: 'en' },
  })
  const created = await create()
  await expect(created).toBeOK()
  const id: number = (await created.json()).book.id
  if (owner === auth)
    trackUploadedBook(id)
  const multipart = new FormData()
  multipart.append('chapterTitle', 'Chapter 1')
  for (const [index, name] of pages.entries()) {
    const file = await fixture(page, name)
    multipart.append('files', new Blob([new Uint8Array(file.buffer)], { type: file.mimeType }), `${index}-${file.name}`)
  }
  const headers = { ...owner, 'Idempotency-Key': randomUUID() }
  const append = () => page.request.post(`/api/books/${id}/manga-chapter`, { headers, multipart })
  await expect(await append()).toBeOK()
  if (replay) {
    expect((await (await create()).json()).book.id).toBe(id)
    expect((await (await append()).json()).book.totalPages).toBe(pages.length)
  }
  return id
}

async function currentPage(page: Page, id: number) {
  return (await (await page.request.get(`/api/books/${id}/info`, { headers: auth })).json()).currentPage
}

async function decoded(page: Page, width: number) {
  await expect(page.locator(image).last()).toHaveJSProperty('naturalWidth', width)
}

function gate() {
  let release!: () => void
  const wait = new Promise<void>((resolve) => { release = resolve })
  return { wait, release }
}

test('shows and commits the image before OCR, ignores late results and rescales WebP boxes', async ({ page }) => {
  const id = await manga(page, ['regular', 'large', 'strip'])
  const slow = gate()
  await page.route('**/page/1/ocr*', async (route) => {
    await slow.wait
    await route.continue()
  })
  await page.goto(`/reader?bookId=${id}&page=1`)
  await decoded(page, 800)
  await expect(page.locator('.ocr-status')).toContainText('Распознаю')
  await page.keyboard.press('ArrowRight')
  await decoded(page, 4000)
  await expect(page).toHaveURL(/page=2/)
  slow.release()
  for (const width of [4000, 1000]) {
    if (width === 1000)
      await page.keyboard.press('ArrowRight')
    await decoded(page, width)
    await expect(page.locator(image)).toHaveCount(1)
    await expect(page.locator(bubble)).toBeVisible()
    const img = await page.locator(image).boundingBox()
    const box = await page.locator(bubble).boundingBox()
    expect((box!.x - img!.x) / img!.width).toBeCloseTo(0.5, 2)
    expect((box!.y - img!.y) / img!.height).toBeCloseTo(0.5, 2)
    if (width === 1000)
      expect(img!.width).toBeGreaterThan(350)
  }
  await expect.poll(() => currentPage(page, id)).toBe(3)
})

test('keeps the previous page through 503, invalid bytes and exit during retry', async ({ page }) => {
  const id = await manga(page, ['regular', 'duplicate'])
  const waiting = gate()
  const slow = gate()
  let calls = 0
  await page.route('**/page/2/image*', async (route) => {
    calls++
    if (calls === 1)
      return route.fulfill({ status: 503 })
    if (calls === 2)
      return route.fulfill({ contentType: 'image/png', body: 'broken' })
    waiting.release()
    await slow.wait
    await route.continue()
  })
  await page.goto(`/book/${id}`)
  await page.locator('.primary-action-btn').first().click()
  await decoded(page, 800)
  await page.keyboard.press('ArrowRight')
  const retry = page.locator('.manga-error button')
  for (const n of [1, 2]) {
    await expect.poll(() => calls).toBe(n)
    await expect(retry).toBeVisible()
    await decoded(page, 800)
    await expect(page).not.toHaveURL(/page=2/)
    await expect(page.locator('.page-info')).toContainText('1 / 2')
    await retry.click()
  }
  await waiting.wait
  await page.locator('.reader-header button').first().click()
  await expect(page).toHaveURL(new RegExp(`/book/${id}`))
  slow.release()
  // Allow the debounced progress writer to run even for a late response.
  await page.waitForTimeout(2000)
  expect(await currentPage(page, id)).toBe(1)
})

test('distinguishes a retryable OCR failure, text without coordinates and an empty page', async ({ page }) => {
  const id = await manga(page, ['retry', 'plain', 'empty'])
  await page.goto(`/reader?bookId=${id}`)
  await decoded(page, 804)
  await page.locator('.ocr-retry').click()
  await expect(page.locator(bubble)).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.unplaced-text button')).toHaveCount(2)
  await expect(page.locator(bubble)).toHaveCount(0)
  await page.locator('.unplaced-text button').first().press('Enter')
  await expect(page.locator('.bubble-popover-container')).toBeVisible()
  await page.locator('.manga-page-wrapper').click({ position: { x: 10, y: 10 } })
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.ocr-status')).toHaveText('Текст не найден')
  await expect(page.locator('.ocr-retry')).toHaveCount(0)
})

test('deletes only the selected quote on the same page and in the same region', async ({ page }) => {
  const id = await manga(page, ['regular', 'duplicate'])
  for (const [pageNum, text, mangaAnchor] of [
    [1, 'Hello world.', undefined],
    [2, 'Hello', undefined],
    [2, '…', undefined],
    [2, 'Hello world.', '1:80:600:200:120'],
  ]) {
    await expect(await page.request.post('/api/highlights', {
      headers: auth,
      data: { bookId: id, pageNum, text, mangaAnchor, color: '#fde047' },
    })).toBeOK()
  }
  await page.goto(`/reader?bookId=${id}`)
  const remove = page.locator('.bubble-actions .delete-btn')
  await page.locator(bubble).press('Enter')
  await expect(remove).toBeVisible()
  await page.keyboard.press('ArrowRight')
  const boxes = page.locator(bubble)
  await expect(boxes).toHaveCount(2)
  await boxes.first().press('Enter')
  await expect(page.locator('.bubble-popover-container')).toBeVisible()
  await expect(remove).toHaveCount(0)
  await boxes.last().press('Enter')
  await expect(remove).toBeVisible()
  await remove.click()
  await expect.poll(async () => {
    const response = await page.request.get(`/api/highlights?bookId=${id}`, { headers: auth })
    const quotes: { pageNum: number, text: string }[] = await response.json()
    return quotes.map(q => `${q.pageNum} ${q.text}`).sort()
  }).toEqual(['1 Hello world.', '2 Hello', '2 …'])
})

test('replays uploads once and refreshes the open book TOC with keyboard navigation', async ({ page }) => {
  const id = await manga(page, ['regular'], true)
  await page.goto(`/book/${id}`)
  const read = page.locator('.primary-action-btn').first()
  await read.click()
  await decoded(page, 800)
  await page.locator('.reader-header button').first().click()
  await page.locator('.desktop-secondary-actions button').last().click()
  await page.getByPlaceholder(/Глава 1|Chapter 1/).fill('Chapter 2')
  await page.locator('#append-files-input').setInputFiles(await fixture(page, 'duplicate'))
  await page.getByRole('button', { name: /^(Добавить|Add)$/ }).last().click()
  await expect(page.locator('.toc-section')).toContainText('Chapter 2')
  await read.click()
  await decoded(page, 800)
  await page.locator('.reader-header button').nth(2).click()
  const chapter = page.locator('.toc-item').filter({ hasText: 'Chapter 2' })
  await expect(chapter).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.page-info')).toContainText('1 / 2')
  await chapter.press('Enter')
  await expect(chapter).toBeHidden()
  await decoded(page, 801)
  await expect(page).toHaveURL(/page=2/)
})

test('retries only missing images without OCR, reads offline and syncs progress on reconnect', async ({ page }) => {
  const id = await manga(page, ['regular', 'duplicate', 'plain'])
  const downloads: number[] = []
  let ocr = 0
  await page.route('**/page/*/image*', (route) => {
    const num = Number(route.request().url().match(/page\/(\d+)/)?.[1])
    downloads.push(num)
    return num === 2 && downloads.length === 2 ? route.fulfill({ status: 503 }) : route.continue()
  })
  page.on('request', (req) => {
    if (req.url().includes('/ocr?'))
      ocr++
  })
  await page.goto(`/book/${id}`)
  await page.locator('.desktop-secondary-actions button').first().click()
  await page.getByRole('button', { name: /^(Начать|Start)$/ }).last().click()
  const progress = page.locator('.sync-progress-view')
  await expect(progress).toContainText('Не сохранены страницы 2')
  await expect(progress).toContainText('2 / 3')
  await page.getByText('Повторить пропущенные').click()
  await expect(progress).toContainText('Успешно завершено')
  expect(downloads).toEqual([1, 2, 3, 2])
  expect(ocr).toBe(0)
  await page.getByRole('button', { name: /^(Закрыть|Close)$/ }).last().click()
  await page.locator('.primary-action-btn').first().click()
  await decoded(page, 800)
  await page.context().setOffline(true)
  await page.keyboard.press('ArrowRight')
  await decoded(page, 801)
  await page.keyboard.press('ArrowRight')
  await decoded(page, 802)
  await page.context().setOffline(false)
  await expect.poll(() => currentPage(page, id)).toBe(3)
})

test('combines parallel translation with auto analysis and opens grammar explanations', async ({ page }) => {
  const id = await manga(page, ['regular'])
  await page.addInitScript(() => {
    localStorage.setItem('global-auto-analyze-page', 'true')
    localStorage.setItem('global-parallel-view-mode', 'split')
    localStorage.setItem('global-parallel-show-grammar', 'true')
  })
  const sentences: string[] = []
  await page.route('**/analyze-batch*', async (route) => {
    const items: { id: string, sentence: string }[] = route.request().postDataJSON().items
    sentences.push(...items.map(item => item.sentence))
    // Cross the normal 1-second auto-analysis debounce.
    await new Promise(resolve => setTimeout(resolve, 1450))
    await route.fulfill({ json: { results: items.map(item => ({
      id: item.id,
      analysis: { translation: 'Привет!', transcription: '', vocabulary: [], grammarRules: [{ pattern: 'Hello!', explanation: 'Greeting', example: 'Hi.' }] },
    })) } })
  })
  await page.goto(`/reader?bookId=${id}`)
  await page.locator('.grammar-rule-badge').first().click({ timeout: 12000 })
  await expect(page.locator('.grammar-popover')).toContainText('Greeting')
  expect(sentences.filter(s => s === 'Hello world.')).toHaveLength(1)
})

test('supports pinch, bounded pan, rotation, reset and keyboard access to speech bubbles', async ({ page }) => {
  const id = await manga(page, ['regular', 'duplicate'])
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/reader?bookId=${id}`)
  await expect(page.locator(bubble)).toBeVisible()
  const img = page.locator(image)
  const reset = page.getByRole('button', { name: 'Сбросить масштаб' })
  const before = await img.boundingBox()
  const session = await page.context().newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { id: number, x: number, y: number }[]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints })
  const y = Math.round(before!.y + before!.height / 2)
  await touch('touchStart', [{ x: 140, y, id: 1 }, { x: 240, y, id: 2 }])
  await touch('touchMove', [{ x: 90, y, id: 1 }, { x: 290, y, id: 2 }])
  await touch('touchEnd', [])
  await expect(reset).toContainText('200%')
  await touch('touchStart', [{ x: 180, y, id: 1 }])
  await touch('touchMove', [{ x: 220, y: y - 120, id: 1 }])
  await touch('touchEnd', [])
  await page.mouse.move(160, y)
  await page.mouse.wheel(0, 4000)
  await page.setViewportSize({ width: 844, height: 390 })
  await expect.poll(async () => {
    const rect = await img.boundingBox()
    return rect!.y + rect!.height
  }).toBeGreaterThan(100)
  await reset.click()
  await expect(reset).toHaveText('100%')
  await expect(page.getByRole('button', { name: 'Все реплики' })).toHaveCount(0)
  await page.locator(bubble).first().press('Enter')
  await expect(page.locator('.bubble-popover-container')).toBeVisible()
})

test('loads the dictionary after OCR and re-recognizes after direction changes', async ({ page }) => {
  const id = await manga(page, ['regular'])
  const base = `/api/books/${id}`
  const info = async () => (await page.request.get(`${base}/info`, { headers: auth })).json()
  const version = async () => (await (await page.request.get(`${base}/page/1`, { headers: auth })).json()).ocrVersion
  await expect(await page.request.post('/api/dictionary?targetLang=ru', {
    headers: auth,
    data: { word: 'world', language: 'en', translation: 'мир', contextBookId: id },
  })).toBeOK()
  const firstDict = page.waitForResponse(res => res.url().includes(`${base}/page/1/dict`))
  const firstVersion = await version()
  expect((await info()).analyzedPages).toBe(0)
  const order: string[] = []
  page.on('response', (res) => {
    if (res.url().includes(`${base}/page/1/ocr`) && res.ok())
      order.push('ocr')
  })
  page.on('request', (req) => {
    if (req.url().includes(`${base}/page/1/dict`))
      order.push('dict')
  })
  await page.goto(`/reader?bookId=${id}`)
  await expect.poll(() => order).toEqual(['ocr', 'dict'])
  expect((await (await firstDict).json()).pageDictionary.world).toMatchObject({ translation: 'мир', isUserDict: true })
  expect((await info()).analyzedPages).toBe(1)
  const knownVersion = await version()
  await page.getByRole('button', { name: 'Распознать страницу заново' }).click()
  await expect.poll(() => order).toEqual(['ocr', 'dict', 'ocr', 'dict'])
  expect(await version()).not.toBe(knownVersion)
  await expect(await page.request.patch(base, { headers: auth, data: { textDirection: 'rtl' } })).toBeOK()
  expect(await version()).not.toBe(firstVersion)
  expect((await info()).analyzedPages).toBe(0)
  await page.reload()
  await expect(page.locator(bubble)).toBeVisible()
  expect((await info()).analyzedPages).toBe(1)
  await expect.poll(async () => (await info()).stats?.totalWords).toBeGreaterThan(0)
  await expect(await page.request.delete('/api/dictionary/world?language=en&targetLang=ru', { headers: auth })).toBeOK()
})

test('retries a direct image failure and keeps a normally viewed page available offline', async ({ page }) => {
  const id = await manga(page, ['regular', 'duplicate'])
  await page.route('**/page/1/image*', route => route.fulfill({ status: 503 }), { times: 1 })
  await page.goto(`/reader?bookId=${id}&page=1`)
  await expect(page.locator('.manga-error')).toBeVisible()
  await expect(page).toHaveURL(/reader.*page=1/)
  await page.locator('.manga-error button').click()
  await expect(page.locator(bubble)).toBeVisible()
  await page.locator('.reader-footer button').last().click()
  await decoded(page, 801)
  await page.context().setOffline(true)
  await page.keyboard.press('ArrowLeft')
  await decoded(page, 800)
  await expect(page.locator(bubble)).toHaveCount(1)
  await expect(page.locator('.ocr-retry')).toHaveCount(0)
})

test('reopens saved images and OCR in a fresh offline PWA tab', async ({ context, page }) => {
  test.skip(process.env.E2E_PREVIEW !== '1', 'Requires the production service worker.')
  const id = await manga(page, ['regular', 'duplicate'])
  await page.goto(`/book/${id}`)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.locator('.desktop-secondary-actions button').first().click()
  await page.getByRole('checkbox', { name: 'Распознавание текста' }).click()
  await page.getByRole('button', { name: 'Начать', exact: true }).click()
  await expect(page.locator('.sync-progress-view')).toContainText('Успешно завершено')
  await page.locator('.dialog-footer').getByRole('button', { name: 'Закрыть' }).click()
  await page.locator('.primary-action-btn').first().click()
  await decoded(page, 800)
  const url = page.url()
  await page.close()
  await context.setOffline(true)
  const offline = await context.newPage()
  await offline.goto(url)
  await decoded(offline, 800)
  await expect(offline.locator(bubble)).toHaveCount(1)
  await offline.keyboard.press('ArrowRight')
  await decoded(offline, 801)
  await expect(offline.locator(bubble)).toHaveCount(2)
})

test('resumes multi-chapter creation after a lost response without duplicating a chapter', async ({ page }) => {
  const title = `Two chapters ${randomUUID()}`
  const keys: string[] = []
  let created = 0
  let bookId = 0
  await page.route('**/books/custom*', async (route) => {
    created++
    const response = await route.fetch()
    bookId = (await response.json()).book.id
    trackUploadedBook(bookId)
    await route.fulfill({ response })
  })
  await page.route('**/manga-chapter*', async (route) => {
    keys.push(route.request().headers()['idempotency-key'])
    const response = await route.fetch()
    if (keys.length === 2)
      return route.fulfill({ status: 503, json: { error: 'Lost response' } })
    await route.fulfill({ response })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  const modal = page.getByRole('dialog').filter({ hasText: 'Добавление книги' })
  await modal.getByText('Собрать из изображений').click()
  await modal.getByPlaceholder('Введите название...').fill(title)
  await modal.getByText('Добавить главу').click()
  const inputs = modal.locator('.chapter-files input')
  await inputs.first().setInputFiles(await fixture(page, 'regular'))
  await inputs.last().setInputFiles(await fixture(page, 'duplicate'))
  await modal.getByText('Сохранить и загрузить').click()
  await modal.getByText('Повторить с главы 2').click()
  await expect(modal).toBeHidden()
  expect(created).toBe(1)
  expect(keys).toHaveLength(3)
  expect(keys[1]).toBeTruthy()
  expect(keys[1]).toBe(keys[2])
  const info = await page.request.get(`/api/books/${bookId}/info`, { headers: auth })
  expect((await info.json()).totalPages).toBe(2)
})

test('ignores a late translation when another quote draft is open', async ({ page }) => {
  const id = await manga(page, ['plain'])
  const late = gate()
  const first = gate()
  await page.route(`**/books/${id}/analyze*`, async (route) => {
    const sentence = route.request().postDataJSON().sentence
    if (sentence === 'Hello world.') {
      first.release()
      await late.wait
    }
    await route.fulfill({ json: {
      translation: sentence === 'Hello world.' ? 'Первый перевод' : 'Второй перевод',
      transcription: '', grammarRules: [], vocabulary: [],
    } })
  })
  await page.goto(`/reader?bookId=${id}`)
  const lines = page.locator('.unplaced-text button')
  const save = page.getByRole('button', { name: 'В цитаты', exact: true })
  const modal = page.getByRole('dialog').filter({ has: page.locator('.save-quote-content') })
  await lines.first().click()
  await save.click()
  await first.wait
  await modal.getByText('Отмена', { exact: true }).click()
  await lines.last().click()
  await save.click()
  await expect(modal).toContainText('Второй перевод')
  const arrived = page.waitForResponse(response => response.url().includes(`/books/${id}/analyze`))
  late.release()
  await arrived
  await modal.getByText('Сохранить', { exact: true }).click()
  await expect(modal).toBeHidden()
  const response = await page.request.get(`/api/highlights?bookId=${id}`, { headers: auth })
  expect(await response.json()).toMatchObject([{ text: 'Second line.', translation: 'Второй перевод', mangaAnchor: '1:0:0:0:0' }])
})

test('uses the oriented dimensions and actual formats of EXIF JPEG and AVIF', async ({ page }) => {
  const id = await manga(page, ['rotated', 'avif'])
  await page.goto(`/reader?bookId=${id}`)
  for (const [pageNum, width, height] of [[1, 805, 1200], [2, 720, 1080]]) {
    if (pageNum === 2)
      await page.keyboard.press('ArrowRight')
    await decoded(page, width)
    await expect(page.locator(image)).toHaveCount(1)
    await expect(page.locator(bubble)).toBeVisible()
    const result = await page.request.get(`/api/books/${id}/page/${pageNum}`, { headers: auth })
    expect(await result.json()).toMatchObject({ imageWidth: width, imageHeight: height })
    const position = await page.locator(bubble).evaluate(el => [el.style.left, el.style.top])
    expect(position).toEqual(['50%', '50%'])
  }
})

test('keeps dense overlays aligned and highlighted while panning', async ({ page }, testInfo) => {
  const bookId = await manga(page, ['regular'])
  const blocks = Array.from({ length: 100 }, (_, id) => ({
    id, text: `Line ${id}`, x: (id % 10) * 80 + 10, y: Math.floor(id / 10) * 120 + 15, w: 60, h: 90,
  }))
  const quotes = Array.from({ length: 1000 }, (_, i) => ({
    id: i + 1, bookId, pageNum: Math.floor(i / 100) + 1, text: blocks[i % 100].text,
    color: '#fde047', userId: 1, createdAt: '2026-01-01',
  }))
  await page.route('**/api/highlights?*', route => route.fulfill({ json: quotes }))
  await page.route('**/page/1/ocr*', route => route.fulfill({ json: { ocrBlocks: blocks, ocrVersion: 'dense-page' } }))
  await page.goto(`/reader?bookId=${bookId}`)
  await expect(page.locator('.ocr-bubble.has-highlight')).toHaveCount(100)
  await page.getByRole('button', { name: 'Увеличить', exact: true }).click()
  const wrapper = page.locator('.manga-page-wrapper')
  const result = await wrapper.evaluate(async (el) => {
    const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve))
    const bubbles = Array.from(el.querySelectorAll('.ocr-bubble'))
    const samples = []
    const before = el.style.transform
    let previous = await frame()
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 200, clientY: 200 }))
    for (let n = 1; n <= 24; n++) {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 200 + n, clientY: 200 + 2 * n }))
      const now = await frame()
      samples.push(now - previous)
      previous = now
    }
    window.dispatchEvent(new MouseEvent('mouseup'))
    return {
      moved: before !== el.style.transform,
      retained: bubbles.every(node => node.isConnected && node.classList.contains('has-highlight')),
      samples,
    }
  })
  // Record frame intervals without tying CI success to the runner's display rate.
  await testInfo.attach('pan-frame-intervals-ms', { body: JSON.stringify(result.samples), contentType: 'application/json' })
  expect(result.moved).toBe(true)
  expect(result.retained).toBe(true)
  const frame = await page.locator(image).boundingBox()
  const box = await page.locator(bubble).nth(55).boundingBox()
  expect((box!.x - frame!.x) / frame!.width).toBeCloseTo(blocks[55].x / 800, 2)
  expect((box!.y - frame!.y) / frame!.height).toBeCloseTo(blocks[55].y / 1200, 2)
})

test('keeps saved quotes attached to their text when plain OCR lines change order', async ({ page }) => {
  const id = await manga(page, ['plain'])
  await expect(await page.request.post('/api/highlights', {
    headers: auth,
    data: { bookId: id, pageNum: 1, text: 'Hello world.', mangaAnchor: '0:0:0:0:0', color: '#fde047' },
  })).toBeOK()
  await page.goto(`/reader?bookId=${id}`)
  const lines = page.locator('.unplaced-text button')
  const remove = page.locator('.bubble-actions .delete-btn')
  await lines.first().click()
  await expect(remove).toBeVisible()
  await page.locator('.manga-page-wrapper').click({ position: { x: 10, y: 10 } })
  await page.route('**/page/1/ocr*', route => route.fulfill({ json: {
    ocrVersion: 'reordered',
    ocrBlocks: ['Second line.', 'Hello world.'].map((text, id) => ({ id, text, x: 0, y: 0, w: 0, h: 0 })),
  } }))
  await page.getByRole('button', { name: 'Распознать страницу заново' }).click()
  await expect(lines.first()).toContainText('Second line.')
  await lines.first().click()
  await expect(page.locator('.bubble-popover-container')).toBeVisible()
  await expect(remove).toHaveCount(0)
  await lines.last().click()
  await expect(remove).toBeVisible()
})

test('keeps retry in view after a failed turn halfway down a long strip', async ({ page }) => {
  const id = await manga(page, ['strip', 'regular'])
  await page.goto(`/reader?bookId=${id}`)
  await decoded(page, 1000)
  const scroll = page.locator('.manga-reader-view')
  await scroll.evaluate(el => el.scrollTop = (el.scrollHeight - el.clientHeight) * 0.56)
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(5000)
  await page.route('**/page/2/image*', route => route.fulfill({ status: 503 }), { times: 1 })
  await page.keyboard.press('ArrowRight')
  const retry = page.locator('.manga-error button')
  await expect(retry).toBeInViewport({ ratio: 1 })
  expect(await scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(5000)
  const savedPosition = await page.evaluate(id => {
    const key = Object.keys(localStorage).find(key => key.startsWith('insight_scroll_') && key.endsWith(`_${id}_1`))
    return key ? Number(localStorage.getItem(key)) : 0
  }, id)
  expect(savedPosition).toBeCloseTo(0.56, 1)
  await retry.click()
  await decoded(page, 800)
  await expect(retry).toHaveCount(0)
})

test('recovers a failed first chapter as a draft without opening page 1 of 0', async ({ page }) => {
  const title = `Draft ${randomUUID()}`
  await page.goto('/')
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  const modal = page.getByRole('dialog').filter({ hasText: 'Добавление книги' })
  await modal.getByText('Собрать из изображений').click()
  await modal.getByPlaceholder('Введите название...').fill(title)
  await modal.locator('.chapter-files input').first().setInputFiles({
    name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('bad'),
  })
  const created = page.waitForResponse(res => res.url().includes('/books/custom') && res.ok())
  await modal.getByText('Сохранить и загрузить').click()
  await expect(modal.getByText('Повторить с главы 1')).toBeVisible()
  const id = (await (await created).json()).book.id
  trackUploadedBook(id)
  await page.reload()
  const card = page.locator('.book-card', { hasText: title })
  await expect(card).toContainText('Черновик')
  await card.click()
  const append = page.getByRole('button', { name: 'Добавить первую главу' })
  await expect(append).toBeVisible()
  await expect(page.locator('.primary-action-btn')).toHaveCount(0)
  await page.goto(`/reader?bookId=${id}`)
  await expect(page).toHaveURL(new RegExp(`/book/${id}$`))
  await append.click()
  await page.getByPlaceholder(/Глава 1|Chapter 1/).fill('Chapter 1')
  await page.locator('#append-files-input').setInputFiles(await fixture(page, 'regular'))
  await page.getByRole('button', { name: /^(Добавить|Add)$/ }).last().click()
  await page.locator('.primary-action-btn').click()
  await decoded(page, 800)
})

test('reports incomplete sentence and audio downloads and retries missing operations', async ({ page }) => {
  const id = await manga(page, ['regular'])
  let analysis = 0
  let audio = 0
  await page.route('**/analyze-batch*', async (route) => {
    if (++analysis === 1)
      return route.fulfill({ status: 503, json: { error: 'Analysis unavailable' } })
    const items = route.request().postDataJSON().items as { id: string }[]
    await route.fulfill({ json: { results: items.map(item => ({
      id: item.id, analysis: { translation: 'Привет!', transcription: '', vocabulary: [], grammarRules: [] },
    })) } })
  })
  await page.route('**/tts?*', route => ++audio < 3
    ? route.fulfill({ status: 503, json: { error: 'No audio' } })
    : route.fulfill({ json: { audioBase64: 'QUJD' } }))
  await page.goto(`/book/${id}`)
  await page.locator('.desktop-secondary-actions button').first().click()
  for (const text of ['Анализ предложений', 'Озвучка предложений'])
    await page.getByRole('checkbox', { name: text }).click()
  await page.getByRole('button', { name: 'Начать', exact: true }).click()
  const progress = page.locator('.sync-progress-view')
  await expect(progress).toContainText('Нет разбора на стр. 1')
  await expect(progress).toContainText('Нет озвучки на стр. 1')
  await expect(progress).not.toContainText('100%')
  const retry = page.getByText('Повторить пропущенные')
  await retry.click()
  await expect(progress).not.toContainText('Нет разбора на стр. 1')
  await expect(progress).toContainText('Нет озвучки на стр. 1')
  await retry.click()
  await expect(progress).toContainText('Успешно завершено')
  expect(analysis).toBe(2)
  expect(audio).toBe(3)
})

test('previews chapter size and tokens and keeps a retry within the chosen chapter offline', async ({ page }) => {
  const id = await manga(page, ['regular'])
  const multipart = new FormData()
  multipart.append('chapterTitle', 'Chapter 2')
  let bytes = 0
  for (const name of ['duplicate', 'plain']) {
    const file = await fixture(page, name)
    bytes += file.buffer.length
    multipart.append('files', new Blob([new Uint8Array(file.buffer)], { type: file.mimeType }), file.name)
  }
  await expect(await page.request.post(`/api/books/${id}/manga-chapter`, {
    headers: { ...auth, 'Idempotency-Key': randomUUID() }, multipart,
  })).toBeOK()
  const info = await page.request.get(`/api/books/${id}/info`, { headers: auth })
  expect((await info.json()).toc[1].imageBytes).toBe(bytes)
  const downloads: number[] = []
  await page.route('**/page/*/image*', (route) => {
    const num = Number(route.request().url().match(/page\/(\d+)/)?.[1])
    downloads.push(num)
    return downloads.length === 2 ? route.fulfill({ status: 503 }) : route.continue()
  })
  await page.goto(`/book/${id}`)
  await page.locator('.desktop-secondary-actions button').first().click()
  await page.setViewportSize({ width: 390, height: 844 })
  const estimate = page.locator('.sync-estimate strong')
  await expect(estimate.first()).toHaveText('3')
  const layout = () => page.locator('.sync-setup, .sync-option, .setup-actions').evaluateAll(nodes =>
    nodes.map(node => Math.round(node.getBoundingClientRect().top)))
  // A viewport change may cancel the desktop transition and start a mobile one.
  await expect.poll(() => page.locator('.sync-setup').evaluate(el =>
    el.closest('[role="dialog"]')?.getAnimations().filter(anim => anim.playState === 'running').length)).toBe(0)
  const initial = await layout()
  await page.getByRole('checkbox', { name: 'Все главы' }).click()
  const start = page.getByRole('button', { name: 'Начать', exact: true })
  await expect(start).toBeDisabled()
  await expect(page.getByText('Выберите хотя бы одну главу')).toBeVisible()
  expect(await layout()).toEqual(initial)
  await page.getByRole('checkbox', { name: /Chapter 2/ }).click()
  await expect(estimate.first()).toHaveText('2')
  await expect(estimate.last()).toHaveText('0')
  const ocr = page.getByRole('checkbox', { name: 'Распознавание текста' })
  await ocr.press('Space')
  await expect(estimate.last()).toHaveText(/3\s?000/)
  expect(await layout()).toEqual(initial)
  await ocr.click()
  expect(downloads).toEqual([])
  await start.click()
  const progress = page.locator('.sync-progress-view')
  await expect(progress).toContainText('Не сохранены страницы 3')
  await expect(progress).toContainText('1 / 2')
  await page.getByText('Повторить пропущенные').click()
  await expect(progress).toContainText('Успешно завершено')
  await expect(progress).toContainText('2 / 2')
  expect(downloads).toEqual([2, 3, 3])
  await page.getByRole('button', { name: 'Закрыть', exact: true }).last().click()
  await page.context().setOffline(true)
  await page.locator('.toc-item').filter({ hasText: 'Chapter 2' }).click()
  await decoded(page, 801)
  await page.keyboard.press('ArrowRight')
  await decoded(page, 802)
})

test('keeps the second sync cancellable while an old table of contents request settles', async ({ page }) => {
  const id = await manga(page, ['regular'])
  await page.goto(`/book/${id}`)
  await page.locator('.desktop-secondary-actions button').first().click()
  const start = page.getByRole('button', { name: 'Начать', exact: true })
  const stop = page.getByRole('button', { name: 'Остановить', exact: true })
  const holds = [gate(), gate()]
  const settled = gate()
  let requests = 0
  await page.route(`**/books/${id}/toc*`, async (route) => {
    const index = requests++
    await holds[index]?.wait
    await route.continue()
    if (index === 0)
      settled.release()
  })
  try {
    await start.click()
    await expect.poll(() => requests).toBe(1)
    await stop.click()
    await start.click()
    await expect.poll(() => requests).toBe(2)
    holds[0].release()
    await settled.wait
    await expect(stop).toBeVisible()
    await stop.click()
    await expect(start).toBeVisible()
  }
  finally {
    holds.forEach(hold => hold.release())
  }
  await start.click()
  await expect(page.locator('.sync-progress-view')).toContainText('Успешно завершено')
})

test('keeps long parallel translations scrollable inside the scan with grammar on its own row', async ({ page }, testInfo) => {
  const id = await manga(page, ['duplicate'])
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    localStorage.setItem('global-auto-analyze-page', 'true')
    localStorage.setItem('global-parallel-view-mode', 'split')
    localStorage.setItem('global-parallel-show-grammar', 'true')
  })
  await page.route('**/analyze-batch*', async (route) => {
    const items: { id: string }[] = route.request().postDataJSON().items
    const analysis = {
      translation: 'В книге об истории Китая упоминается, что император не выполнял свои обязанности. '.repeat(8).trim(),
      transcription: '',
      vocabulary: [],
      grammarRules: ['在…中 (zài…zhōng)', '不好好 + V', '整天 + V', '靠 + V/N'].map(pattern => ({
        pattern, explanation: 'Пример правила', example: 'Пример',
      })),
    }
    await route.fulfill({ json: { results: items.map(item => ({ id: item.id, analysis })) } })
  })
  await page.goto(`/reader?bookId=${id}`)
  const pane = page.locator('.manga-translations-pane')
  await expect(pane.locator('.grammar-rule-badge')).toHaveCount(8)
  const bounds = await page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
    const scan = rect('.manga-image')
    const right = rect('.manga-translations-pane')
    return {
      top: right.top - scan.top,
      bottom: right.bottom - scan.bottom,
      toolbarGap: scan.top - rect('.manga-toolbar').bottom,
      footerGap: rect('.reader-footer').top - scan.bottom,
      grammarGap: rect('.grammar-rules-container').top - rect('.translation-text').bottom,
    }
  })
  expect(Math.abs(bounds.top)).toBeLessThan(1)
  expect(Math.abs(bounds.bottom)).toBeLessThan(1)
  expect(Math.abs(bounds.toolbarGap)).toBeLessThanOrEqual(6)
  expect(Math.abs(bounds.footerGap)).toBeLessThanOrEqual(6)
  expect(bounds.grammarGap).toBeGreaterThan(0)
  await page.screenshot({ path: testInfo.outputPath('parallel.png') })
  await pane.hover()
  await page.mouse.wheel(0, 500)
  await expect.poll(() => pane.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  expect(await page.locator('.manga-reader-view').evaluate(el => el.scrollTop)).toBe(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => pane.evaluate(el => el.clientHeight)).toBeGreaterThan(100)
  expect(await pane.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
})

test('shows kit tooltips for manga controls instead of native titles', async ({ page }) => {
  const id = await manga(page, ['regular'])
  await page.goto(`/reader?bookId=${id}`)
  const refresh = page.getByRole('button', { name: 'Распознать страницу заново' })
  await expect(refresh).toBeVisible()
  await expect(page.locator('.manga-toolbar [title], .reader-footer [title]')).toHaveCount(0)
  await page.keyboard.press('Tab')
  await refresh.focus()
  await expect(page.getByRole('tooltip')).toHaveText('Распознать страницу заново')
  await page.locator(bubble).press('Enter')
  await expect(page.locator('.bubble-actions')).toBeVisible()
  await expect(page.locator('.bubble-actions [title]')).toHaveCount(0)
})

test('lets a non-admin owner read OCR but not force recognition again', async ({ page }) => {
  const credentials = { login: `ocr-${randomUUID().slice(0, 8)}`, password: 'reader-test-password' }
  await expect(await page.request.post('/api/admin/users', {
    headers: auth,
    data: { username: credentials.login, password: credentials.password, role: 'user' },
  })).toBeOK()
  const login = await page.request.post('/api/auth/login', { data: credentials })
  await expect(login).toBeOK()
  const headers = { Authorization: `Bearer ${(await login.json()).token}` }
  await expect(await page.request.post('/api/auth/session/upgrade', { headers })).toBeOK()
  const id = await manga(page, ['regular'], false, headers)
  await page.goto(`/reader?bookId=${id}`)
  await expect(page.locator(bubble)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Распознать страницу заново' })).toHaveCount(0)
  const retry = await page.request.post(`/api/books/${id}/page/1/ocr?refresh=true`, { headers })
  expect(retry.status()).toBe(403)
})
