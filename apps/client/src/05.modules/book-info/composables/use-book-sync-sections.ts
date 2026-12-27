import type { ComputedRef } from 'vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useBookStore } from '~/03.domain/book'
import { calculateProgressPercent } from '../lib/formatters'
import { useBookSyncStore } from '../store/book-sync.store'

export interface SyncSection {
  key: string
  icon: string
  label: string
  done: number
  total: number
  estimatedTotal?: number
  fromCache: number
  percent: number
  precisePercent: number
  status: 'pending' | 'active' | 'done'
  fillClass: string
}

interface SectionParams {
  key: string
  icon: string
  label: string
  done: number
  total: number
  fromCache: number
  fillClass: string
  pagePercent: number
  pagesTotal: number
  isFinished: boolean
  estimatedTotal?: number
}

function computeSectionPercent(
  isFinished: boolean,
  isPages: boolean,
  done: number,
  total: number,
  pagePercent: number,
  estimatedTotal?: number,
): number {
  if (isFinished && total === 0)
    return 100

  if (isPages)
    return calculateProgressPercent(done, total)

  if (!isFinished && estimatedTotal && estimatedTotal > 0)
    return calculateProgressPercent(done, estimatedTotal)

  if (total > 0)
    return calculateProgressPercent(done, total)

  return pagePercent
}

function computeSectionStatus(
  isFinished: boolean,
  isPages: boolean,
  pagesTotal: number,
  done: number,
): SyncSection['status'] {
  if (isFinished)
    return 'done'

  const isPending = isPages ? pagesTotal === 0 : done === 0

  return isPending ? 'pending' : 'active'
}

function createSyncSection(params: SectionParams): SyncSection {
  const isPages = params.key === 'pages'

  const precisePercent = computeSectionPercent(
    params.isFinished,
    isPages,
    params.done,
    params.total,
    params.pagePercent,
    params.estimatedTotal,
  )

  const status = computeSectionStatus(
    params.isFinished,
    isPages,
    params.pagesTotal,
    params.done,
  )

  return {
    key: params.key,
    icon: params.icon,
    label: params.label,
    done: params.done,
    total: params.total,
    estimatedTotal: params.estimatedTotal,
    fromCache: params.fromCache,
    percent: Math.round(precisePercent),
    precisePercent,
    status,
    fillClass: params.fillClass,
  }
}

type SyncProgressData = ReturnType<typeof useBookSyncStore>['syncProgress']
type SyncOptionsData = ReturnType<typeof useBookSyncStore>['syncOptions']
type BookInfoData = ReturnType<typeof useBookStore>['currentBookInfo']

function appendPagesSection(
  list: SyncSection[],
  opts: SyncOptionsData,
  p: SyncProgressData,
  finished: boolean,
  pagePercent: number,
  label: string,
): void {
  if (!opts.cachePages)
    return

  list.push(createSyncSection({
    key: 'pages',
    icon: 'mdi:file-document-multiple-outline',
    label,
    done: p.pagesDone,
    total: p.pagesTotal,
    fromCache: 0,
    fillClass: 'pages-fill',
    pagePercent,
    pagesTotal: p.pagesTotal,
    isFinished: finished,
  }))
}

function appendSentencesSection(
  list: SyncSection[],
  opts: SyncOptionsData,
  p: SyncProgressData,
  finished: boolean,
  pagePercent: number,
  label: string,
  book: BookInfoData,
): void {
  if (!opts.analyzeSentences)
    return

  list.push(createSyncSection({
    key: 'sentences',
    icon: 'mdi:brain',
    label,
    done: p.sentencesDone,
    total: p.sentencesTotal,
    fromCache: p.sentencesFromCache,
    fillClass: 'sentences-fill',
    pagePercent,
    pagesTotal: p.pagesTotal,
    isFinished: finished,
    estimatedTotal: book?.stats?.totalSentences || undefined,
  }))
}

function appendWordsSection(
  list: SyncSection[],
  opts: SyncOptionsData,
  p: SyncProgressData,
  finished: boolean,
  pagePercent: number,
  label: string,
  book: BookInfoData,
): void {
  if (!opts.analyzeWords)
    return

  list.push(createSyncSection({
    key: 'words',
    icon: 'mdi:format-text',
    label,
    done: p.wordsDone,
    total: p.wordsTotal,
    fromCache: p.wordsFromCache,
    fillClass: 'words-fill',
    pagePercent,
    pagesTotal: p.pagesTotal,
    isFinished: finished,
    estimatedTotal: book?.stats?.totalWords || undefined,
  }))
}

function computeEstimatedTts(opts: SyncOptionsData, book: BookInfoData): number | undefined {
  const stats = book?.stats

  if (!stats)
    return undefined

  let total = 0

  if (opts.ttsSentences && stats.totalSentences)
    total += stats.totalSentences

  if (opts.ttsWords && stats.totalWords)
    total += stats.totalWords

  return total > 0 ? total : undefined
}

function appendTtsSection(
  list: SyncSection[],
  opts: SyncOptionsData,
  p: SyncProgressData,
  finished: boolean,
  pagePercent: number,
  label: string,
  book: BookInfoData,
): void {
  if (!opts.ttsSentences && !opts.ttsWords)
    return

  list.push(createSyncSection({
    key: 'tts',
    icon: 'mdi:headphones',
    label,
    done: p.ttsDone,
    total: p.ttsTotal,
    fromCache: p.ttsFromCache,
    fillClass: 'tts-fill',
    pagePercent,
    pagesTotal: p.pagesTotal,
    isFinished: finished,
    estimatedTotal: computeEstimatedTts(opts, book),
  }))
}

export function useBookSyncSections(isFinished: ComputedRef<boolean>) {
  const bookStore = useBookStore()
  const sync = useBookSyncStore()
  const { t } = useI18n()

  const sections = computed<SyncSection[]>(() => {
    const p = sync.syncProgress
    const opts = sync.syncOptions
    const book = p.selectedPages || sync.syncState === 'error' ? null : bookStore.currentBookInfo
    const finished = isFinished.value
    const list: SyncSection[] = []

    const pagePercent = calculateProgressPercent(p.pagesDone, p.pagesTotal)

    appendPagesSection(
      list,
      opts,
      p,
      finished,
      pagePercent,
      t('bookInfo.pagesProcessed'),
    )
    appendSentencesSection(
      list,
      opts,
      p,
      finished,
      pagePercent,
      t('bookInfo.sentences'),
      book,
    )
    appendWordsSection(
      list,
      opts,
      p,
      finished,
      pagePercent,
      t('analysis.words'),
      book,
    )
    appendTtsSection(
      list,
      opts,
      p,
      finished,
      pagePercent,
      t('reader.voiceTts'),
      book,
    )

    return list
  })

  return {
    sections,
  }
}
