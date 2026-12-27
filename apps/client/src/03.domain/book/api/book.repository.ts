import type { IBookRepository } from '../contract'
import { bookMedia } from './book-media'
import { bookPages } from './book-pages'
import { BookShelfRepository } from './book-shelf'

export function createBookRepository(): IBookRepository {
  return Object.assign(new BookShelfRepository(), bookPages, bookMedia)
}
