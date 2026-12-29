import type { CatalogBook, MangaConfig } from './types'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

import { cancel, intro, isCancel, log, multiselect, outro, select, spinner, text } from '@clack/prompts'
import pc from 'picocolors'
import { splitCbz } from './core/batches'
import { launchBrowser } from './core/browser'
import { downloadImageNode } from './core/downloader'
import { safeName, scanLibrary } from './core/library'
import { downloadChapter, getMangaInfo } from './core/parser'
import { createVolume } from './core/volume'
import { bookId, parseCatalog, parseMangaConfig, positions } from './utils/config'

const DOWNLOADS_DIR = path.resolve(process.cwd(), 'downloads')

function getTimestamp(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
}

async function selectTarget() {
  let target = process.argv[2] || (existsSync('manga-config.json') ? 'manga-config.json' : '')
  let autoConfig: MangaConfig | undefined
  let catalogBook: CatalogBook | undefined
  async function readTargetFile() {
    const content = readFileSync(target, 'utf8')
    if (JSON.parse(content)?.books) {
      const books = parseCatalog(content)
      const choice = await select({
        message: 'Что открыть?',
        options: [
          ...books.map((book, i) => ({ value: i, label: book.series, hint: book.url })),
          { value: -1, label: 'Другая манга или JSON-файл' },
        ],
      })
      if (isCancel(choice))
        return
      if (choice >= 0) {
        catalogBook = books[choice]
        target = catalogBook.url
        return true
      }
      target = ''
    }
    else {
      autoConfig = parseMangaConfig(content)
      target = autoConfig.url || ''
    }
    return true
  }

  while (true) {
    if (target.endsWith('.json') && !await readTargetFile())
      return

    if (target)
      break
    const input = await text({ message: 'URL манги или путь к JSON', validate: v => v?.trim() ? undefined : 'Введите адрес' })
    if (isCancel(input))
      return
    target = input.trim()
  }
  const targetUrl = target
  const id = bookId(target)
  function findCatalogBook() {
    try {
      const content = readFileSync('manga-config.json', 'utf8')
      if (JSON.parse(content)?.books)
        catalogBook = parseCatalog(content).find(book => bookId(book.url) === id)
    }
    catch {
      log.warn('Локальный каталог недоступен, продолжаем по URL')
    }
  }

  if (!catalogBook && !autoConfig && existsSync('manga-config.json')) {
    findCatalogBook()
  }
  const preset = catalogBook || autoConfig
  return { targetUrl, id, preset, autoConfig }
}

async function main() {
  intro(pc.bgCyan(pc.black(' 📖 Manhuagui Parser ')))

  const selection = await selectTarget()
  if (!selection)
    return
  const { targetUrl, id, preset, autoConfig } = selection

  const s = spinner()
  s.start('Запуск браузера и обход защиты...')

  let browser: Awaited<ReturnType<typeof launchBrowser>>['browser'] | undefined
  try {
    const session = await launchBrowser()
    browser = session.browser
    const { page } = session
    s.message(`Открываем: ${targetUrl}`)
    const mangaInfo = await getMangaInfo(page, targetUrl)

    if (mangaInfo.groups.length === 0) {
      s.stop('❌ Главы не найдены.')
      cancel('Возможно, сайт требует капчу или изменил верстку.')
      return
    }

    s.stop(`📚 Найдена манга: ${pc.green(mangaInfo.title)}`)

    async function selectGroups() {
      let selectedGroups: typeof mangaInfo.groups = []

      // Автоматический выбор групп на основе конфига
      if (autoConfig?.groups?.length) {
        const filters = autoConfig.groups
        selectedGroups = mangaInfo.groups.filter(g =>
          filters.some(filter => g.name.toLowerCase().includes(filter.toLowerCase())),
        )

        if (selectedGroups.length === 0) {
          log.warn('⚠️ Заданные в конфиге группы не найдены на странице. Выберите их вручную.')
        }
        else {
          log.info(`⚙️ Автоматически выбрано групп: ${pc.cyan(selectedGroups.map(g => g.name).join(', '))}`)
        }
      }

      // Если автовыбор не сработал или конфиг не использовался — спрашиваем вручную
      if (selectedGroups.length === 0) {
        const groupOptions = mangaInfo.groups.map((g, idx) => ({
          value: idx,
          label: `${g.name.replace('单行本', 'Тома').replace('单话', 'Главы').replace('番外篇', 'Бонусы')} · ${g.chapters.length}`,
        }))

        const selectedIndices = await multiselect({
          message: 'Выберите группы для скачивания (Space для выбора, Enter для подтверждения):',
          options: groupOptions,
          required: true,
        })

        if (isCancel(selectedIndices)) {
          cancel('Отменено.')
          return
        }

        selectedGroups = mangaInfo.groups.filter((_, i) => selectedIndices.includes(i))
      }
      return selectedGroups
    }

    const selectedGroups = await selectGroups()
    if (!selectedGroups)
      return

    const all = selectedGroups.flatMap(g => g.chapters).filter(c => c.pages > 0)
    const chaptersToDownload = [...new Map(all.map(c => [c.url, c])).values()]
    if (!chaptersToDownload.length)
      throw new Error('В выбранных группах нет доступных глав')
    const local = scanLibrary(DOWNLOADS_DIR, id, chaptersToDownload, msg => log.warn(msg))
    const pending = chaptersToDownload.filter(c => !local.get(c.url)?.ready)
    const missing = chaptersToDownload.filter(c => !local.has(c.url))
    const ranges = (list: typeof all) => {
      const urls = new Set(list.map(c => c.url))
      const parts: string[] = []
      let start = 0
      for (let i = 0; i <= chaptersToDownload.length; i++) {
        if (urls.has(chaptersToDownload[i]?.url)) {
          start ||= i + 1
        }
        else if (start) {
          parts.push(start === i ? String(i) : `${start}–${i}`)
          start = 0
        }
      }
      return parts.join(', ') || 'нет'
    }
    log.info(`На сайте в выбранных группах — ${chaptersToDownload.length}\nВ готовых файлах — ${ranges(chaptersToDownload.filter(c => local.get(c.url)?.ready))}\nПосле обрыва — ${ranges(pending.filter(c => local.has(c.url)))}\nНе хватает — ${ranges(missing)}`)

    const batches: { title: string, chapters: typeof all }[] = []
    let finalSeriesName = preset?.series || mangaInfo.title
    const selectMode = async () => {
      const mode = autoConfig
        ? 'split'
        : await select({
            message: 'Что собрать? Сохранённые главы будут использованы повторно.',
            options: [
              ...(pending.length ? [{ value: 'resume', label: `Продолжить — ${pending.length} глав, из сети ${missing.length}` }] : [{ value: 'exit', label: 'Всё скачано · выйти' }]),
              ...(pending.length !== missing.length && missing.length ? [{ value: 'missing', label: 'Только отсутствующие по 10 глав в CBZ' }] : []),
              { value: 'items', label: 'Выбрать тома или главы по названию · отдельный файл на каждый' },
              ...(selectedGroups.length > 1 ? [{ value: 'tabs', label: 'Собрать каждую выбранную группу отдельно' }] : []),
              { value: 'single', label: 'Все главы или свои диапазоны' },
              { value: 'split', label: 'Разбить по другому JSON' },
              ...(pending.length ? [{ value: 'exit', label: 'Выйти' }] : []),
            ],
          })
      return mode
    }

    const mode = await selectMode()

    if (isCancel(mode) || mode === 'exit')
      return

    const planBatches = async () => {
      async function splitVolumes() {
        let config = autoConfig
        async function readConfig() {
          const configPath = await text({
            message: 'Укажите путь к JSON-файлу конфига (например, config.json):',
            placeholder: './config.json',
            validate(val) {
              if (!val?.trim())
                return 'Путь не может быть пустым'
              if (!existsSync(path.resolve(process.cwd(), val.trim()))) {
                return 'Файл не найден'
              }
            },
          })

          if (isCancel(configPath)) {
            cancel('Отменено.')
            return
          }

          const fullPath = path.resolve(process.cwd(), (configPath as string).trim())
          const content = readFileSync(fullPath, 'utf-8')

          try {
            return parseMangaConfig(content)
          }
          catch (err) {
            cancel(`❌ Ошибка чтения конфига: ${err instanceof Error ? err.message : String(err)}`)
          }
        }

        if (!config) {
          config = await readConfig()
          if (!config)
            return
        }

        if (config.volumes.length === 0) {
          cancel('❌ Конфиг валиден, но массив "volumes" пуст.')
          return
        }

        if (config.series) {
          finalSeriesName = config.series
        }

        log.info(`✅ Успешно распарсено томов: ${config.volumes.length}`)

        for (const vol of config.volumes) {
          const startIdx = vol.start - 1
          const endIdx = vol.end
          const volChapters = chaptersToDownload.slice(Math.max(0, startIdx), Math.min(chaptersToDownload.length, endIdx))

          if (volChapters.length > 0) {
            batches.push({
              title: vol.title,
              chapters: volChapters,
            })
          }
          else {
            log.warn(`⚠️ Том "${vol.title}" пропущен (главы ${vol.start}-${vol.end} вне диапазона выбранных групп)`)
          }
        }

        if (batches.length === 0) {
          cancel('❌ Ни один том не содержит валидных глав для скачивания из выбранных групп.')
          return
        }
        return true
      }

      async function selectItems() {
        const selected = await multiselect({
          message: 'Выберите тома или главы пробелом',
          options: chaptersToDownload.map(({ url, title, pages }) => ({
            value: url,
            label: `${title} · ${pages} стр.`,
            hint: local.has(url) ? 'на диске' : 'скачать',
          })),
          required: true,
        })
        if (isCancel(selected))
          return
        for (const chapter of chaptersToDownload) {
          if (selected.includes(chapter.url))
            batches.push({ title: chapter.title, chapters: [chapter] })
        }
        return true
      }

      if (mode === 'resume' || mode === 'missing') {
        const chapters = mode === 'resume' ? pending : missing
        batches.push({ title: `Главы ${ranges(chapters).slice(0, 60)}`, chapters })
      }
      else if (mode === 'items') {
        return selectItems()
      }
      else if (mode === 'tabs') {
        for (const group of selectedGroups) {
          const chapters = group.chapters.filter(c => c.pages > 0)
          if (chapters.length)
            batches.push({ title: group.name, chapters })
        }
      }
      else if (mode === 'split') {
        return splitVolumes()
      }
      else {
        const rangePrompt = await text({
          message: `Выбрано ${chaptersToDownload.length} глав. Введите диапазон (например: 1-3, 5, 8-10) или оставьте пустым для скачивания всех:`,
          placeholder: `1-${chaptersToDownload.length}`,
          validate(value) {
            try {
              positions(value || '', chaptersToDownload.length)
            }
            catch (error) {
              return String(error)
            }
          },
        })
        if (isCancel(rangePrompt))
          return
        const chosen = positions(rangePrompt, chaptersToDownload.length)
        const finalChapters = chaptersToDownload.filter((_, i) => chosen.has(i + 1))
        batches.push({
          title: getTimestamp(),
          chapters: finalChapters,
        })
      }
      return true
    }

    if (!await planBatches())
      return

    const writeVolumes = async () => {
      const format = await select({
        message: 'Выберите формат вывода:',
        options: [
          { value: 'cbz', label: 'CBZ · до 10 глав в архиве', hint: 'удобно для Insight Book' },
          { value: 'folder', label: 'Обычная папка с изображениями' },
        ],
      })

      if (isCancel(format)) {
        cancel('Отменено.')
        return
      }

      const isCbz = format === 'cbz'
      const baseMangaDir = path.join(DOWNLOADS_DIR, id)

      const outputs = isCbz
        ? batches.flatMap((batch) => {
            if (batch.chapters.length <= 10 && mode !== 'single')
              return [batch]
            const prefix = mode === 'tabs' || mode === 'split' ? batch.title : 'Главы'
            return splitCbz(batch.chapters, part => `${prefix} ${ranges(part)}`)
          })
        : batches

      log.info(`🚀 Всего будет скачано частей/томов: ${outputs.length}`)

      const skipped: string[] = []
      async function saveVolume(batchIdx: number, batch: typeof outputs[number]) {
        const batchTitleSafe = safeName(`${finalSeriesName} - ${batch.title}`)
        const volume = createVolume(baseMangaDir, batchTitleSafe)
        async function saveChapters() {
          for (const [idx, chapter] of batch.chapters.entries()) {
            const folderPrefix = String(idx + 1).padStart(Math.max(3, String(batch.chapters.length).length), '0')
            const safeChapterTitle = safeName(chapter.title)
            const cached = local.get(chapter.url)
            const chapterDirName = `${folderPrefix}_${safeChapterTitle}`
            s.start(`[${idx + 1}/${batch.chapters.length}] Скачивается: ${chapter.title} (0/${chapter.pages} стр.)`)

            try {
              await volume.chapter(chapter, chapterDirName, cached?.copy ?? (dir => downloadChapter(page, chapter, dir, (p, total) => {
                s.message(`[${idx + 1}/${batch.chapters.length}] Скачивается: ${chapter.title} (${p}/${total} стр.)`)
              })))
              s.stop(`✅ [${idx + 1}/${batch.chapters.length}] Глава "${chapter.title}" ${cached ? 'взята с диска' : 'скачана'}.`)
            }
            catch (err) {
              s.stop(`❌ Ошибка в главе "${chapter.title}": ${err instanceof Error ? err.message : String(err)}`)
              log.warn(`Глава ${chapter.title} была пропущена из-за ошибки.`)
            }
          }
        }

        async function saveCover() {
          // Скачиваем обложку
          if (mangaInfo.coverUrl) {
            const fullCoverUrl = mangaInfo.coverUrl.startsWith('//') ? `https:${mangaInfo.coverUrl}` : mangaInfo.coverUrl
            try {
              await volume.cover(prefix => downloadImageNode(fullCoverUrl, prefix, targetUrl))
            }
            catch {
              log.warn(`Не удалось скачать обложку для ${batch.title}`)
            }
          }
        }

        try {
          log.info(`\n📦 [${batchIdx + 1}/${outputs.length}] Подготовка: ${batch.title} (${batch.chapters.length} глав)`)

          await saveCover()

          await saveChapters()

          const comicInfoTitle = isCbz || mode !== 'single' ? `${finalSeriesName} - ${batch.title}` : finalSeriesName
          const output = volume.finish(comicInfoTitle, isCbz)
          log.info(`Сохранено в ${output}`)
        }
        finally {
          skipped.push(...volume.skipped)
          volume.dispose()
        }
      }

      for (const [batchIdx, batch] of outputs.entries()) {
        await saveVolume(batchIdx, batch)
      }

      if (skipped.length) {
        process.exitCode = 1
        outro(pc.yellow(`Пропущено глав — ${skipped.length}. Для повтора выберите ${skipped.join(', ')}`))
      }
      else {
        outro(pc.green('🎉 Работа успешно завершена!'))
      }
    }

    await writeVolumes()
  }
  catch (error) {
    process.exitCode = 1
    s.stop('❌ Произошла ошибка')
    cancel(error instanceof Error ? error.message : String(error))
  }
  finally {
    await browser?.close()
  }
}

main().catch((error) => {
  cancel(String(error))
  process.exitCode = 1
})
