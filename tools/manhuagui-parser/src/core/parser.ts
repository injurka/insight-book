import type { Page } from 'puppeteer'
import type { ChapterGroup, ChapterInfo, MangaInfo } from '../types'
import path from 'node:path'
import { sleep } from '../utils/sleep'
import { downloadImageNode } from './downloader'
import { isNewPageImage } from './volume'

export async function getMangaInfo(page: Page, mangaUrl: string): Promise<MangaInfo> {
  const url = new URL(mangaUrl)
  if (/^\/comic\/\d+$/.test(url.pathname))
    url.pathname += '/'

  const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 60000 })
  if (response && !response.ok())
    throw new Error(`Не удалось открыть страницу манги (HTTP ${response.status()})`)

  const adultBtn = await page.$('#checkAdult').catch(() => null)
  if (adultBtn) {
    await adultBtn.click()
    await page.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => { })
  }

  const title = await page.$eval('.book-title h1', el => el.textContent?.trim() || 'Unknown_Manga').catch(() => 'Unknown_Manga')
  const coverUrl = await page.$eval('.book-cover img', el => el.getAttribute('src') || '').catch(() => '')

  const groups: ChapterGroup[] = await page.evaluate(() => {
    const result: ChapterGroup[] = []

    document.querySelectorAll('.chapter-list').forEach((list, listIndex) => {
      let titleNode = list.previousElementSibling
      while (titleNode && titleNode.tagName !== 'H4') {
        titleNode = titleNode.previousElementSibling
      }
      const mainTitle = titleNode ? (titleNode as HTMLElement).textContent.trim() : `Группа ${listIndex + 1}`

      const pageNode = list.previousElementSibling
      if (pageNode && pageNode.classList.contains('chapter-page')) {
        const tabs = pageNode.querySelectorAll('ul li a')
        const uls = list.querySelectorAll('ul')

        tabs.forEach((tab, tabIdx) => {
          const subTitle = tab.getAttribute('title') || (tab as HTMLElement).textContent.trim()
          const ul = uls[tabIdx]
          if (ul) {
            const links = Array.from(ul.querySelectorAll('li a')).map((a) => {
              const anchor = a as HTMLAnchorElement
              return {
                title: anchor.getAttribute('title') || anchor.textContent.trim(),
                url: anchor.href,
                pages: parseInt(anchor.querySelector('i')?.textContent.replace(/\D/g, '') || '0', 10),
              }
            })
            result.push({ name: `${mainTitle} (${subTitle})`, chapters: links.reverse() })
          }
        })
      }
      else {
        const links = Array.from(list.querySelectorAll('ul li a')).map((a) => {
          const anchor = a as HTMLAnchorElement
          return {
            title: anchor.getAttribute('title') || anchor.textContent.trim(),
            url: anchor.href,
            pages: parseInt(anchor.querySelector('i')?.textContent.replace(/\D/g, '') || '0', 10),
          }
        })
        result.push({ name: mainTitle, chapters: links.reverse() })
      }
    })
    return result
  })

  return { title, coverUrl, groups }
}

export async function downloadChapter(
  page: Page,
  chapter: ChapterInfo,
  chapterDir: string,
  onProgress: (p: number, total: number) => void,
): Promise<number> {
  await page.goto(chapter.url, { waitUntil: 'domcontentloaded', timeout: 60000 })

  const adultBtn = await page.$('#checkAdult').catch(() => null)
  if (adultBtn) {
    await adultBtn.click()
    await page.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => { })
  }

  const mangaFileExists = await page.waitForSelector('#mangaFile', { timeout: 15000 }).then(() => true).catch(() => false)
  if (!mangaFileExists) {
    const errorTxt = await page.$eval('#errorTxt, .errorTxt, .warning, .block-msg', el => el.textContent?.trim()).catch(() => '')
    if (errorTxt) {
      throw new Error(`Сайт вернул ошибку: ${errorTxt}`)
    }
    throw new Error('Элемент #mangaFile не найден на странице. Возможно, работает защита Cloudflare или блокировка региона (нужен VPN).')
  }

  const seen = new Set<string>()
  let prevSrc = ''
  const DELAY_BETWEEN_PAGES = 1000
  let downloadedCount = 0

  async function resolvePageImage(p: number) {
    let imgUrl = ''
    for (let retry = 0; retry < 3; retry++) {
      try {
        await page.waitForFunction((prev) => {
          const img = document.querySelector('#mangaFile') as HTMLImageElement
          return img && img.src
            && !img.src.includes('loading.gif')
            && !img.src.includes('pixel.gif')
            && !img.src.includes('none.gif')
            && img.src !== prev
        }, { timeout: 15000 }, prevSrc)

        imgUrl = await page.$eval('#mangaFile', el => (el as HTMLImageElement).src).catch(() => '')
        if (isNewPageImage(imgUrl, prevSrc) && !seen.has(imgUrl))
          break
      }
      catch {
        imgUrl = await page.$eval('#mangaFile', el => (el as HTMLImageElement).src).catch(() => '')
        if (isNewPageImage(imgUrl, prevSrc) && !seen.has(imgUrl))
          break

        await page.evaluate((pageNum) => {
          const reader = (window as Window & { SMH?: { reader?: { goto: (p: number) => void } } }).SMH?.reader
          if (reader) {
            reader.goto(pageNum)
          }
          else {
            window.location.hash = `#p=${pageNum}`
            window.dispatchEvent(new Event('hashchange'))
          }
        }, p)
        await sleep(2000)
      }
    }
    return imgUrl
  }

  for (let p = 1; p <= chapter.pages; p++) {
    await page.evaluate((pageNum) => {
      const reader = (window as Window & { SMH?: { reader?: { goto: (p: number) => void } } }).SMH?.reader
      if (reader) {
        reader.goto(pageNum)
      }
      else {
        const select = document.querySelector('#pageSelect') as HTMLSelectElement
        if (select) {
          select.value = pageNum.toString()
          select.dispatchEvent(new Event('change'))
        }
        else {
          window.location.hash = `#p=${pageNum}`
          window.dispatchEvent(new Event('hashchange'))
        }
      }
    }, p)

    let imgUrl = await resolvePageImage(p)

    if (!isNewPageImage(imgUrl, prevSrc) || seen.has(imgUrl)) {
      throw new Error(`Не удалось получить ссылку для страницы ${p}`)
    }

    seen.add(imgUrl)
    prevSrc = imgUrl
    if (imgUrl.startsWith('//')) {
      imgUrl = `https:${imgUrl}`
    }
    else if (imgUrl.startsWith('/')) {
      imgUrl = `https://www.manhuagui.com${imgUrl}`
    }

    const pageFileName = `page_${p.toString().padStart(Math.max(3, String(chapter.pages).length), '0')}`
    const savePathWithoutExt = path.join(chapterDir, pageFileName)

    await downloadImageNode(imgUrl, savePathWithoutExt, page.url())
    downloadedCount++

    onProgress(p, chapter.pages)
    await sleep(DELAY_BETWEEN_PAGES)
  }

  return downloadedCount
}
