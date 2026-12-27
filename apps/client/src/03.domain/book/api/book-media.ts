import type { BookMedia } from '../contract'
import type { ApiRequestOptions } from '~/01.shared/types/requests'
import { offlineService } from '~/00.infrastructure/database/offline.service'
import { api } from '~/00.infrastructure/http/api.service'

export const bookMedia: BookMedia = {
  discardImage(bookId: number, pageNum: number) {
    return offlineService.discardImage(bookId, pageNum)
  },

  async getLocalImage(bookId: number, pageNum: number) {
    return offlineService.getImage(bookId, pageNum)
  },

  async fetchImageBlob(url: string, options?: ApiRequestOptions) {
    return api.books.fetchImageBlob(url, options)
  },

  async saveLocalImage(bookId: number, pageNum: number, blob: Blob) {
    await offlineService.saveImage(bookId, pageNum, blob)
  },

  async getLocalCovers(bookIds: number[]) {
    return offlineService.getCovers(bookIds)
  },

  async getLocalCover(bookId: number) {
    return offlineService.getCover(bookId)
  },

  async saveLocalCover(bookId: number, blob: Blob) {
    await offlineService.saveCover(bookId, blob)
  },
}
