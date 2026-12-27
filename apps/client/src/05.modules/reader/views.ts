import { lazyComponent } from '~/01.shared/lib/lazy-component'

export const BookReaderView = lazyComponent(() => import('./ui/book-reader-view.vue'))
export const MangaReaderView = lazyComponent(() => import('./ui/manga-reader-view.vue'))
