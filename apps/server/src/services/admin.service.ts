import type { BookReviewDecision } from '@injurka/insight-book-contracts'
import type { DatabaseExecutor } from '../db'
import path from 'node:path'
import { and, eq, or } from 'drizzle-orm'
import { ERROR_CODES } from '../constants/error-codes'
import { ROLES } from '../constants/roles'
import { db } from '../db'
import { books, users } from '../db/schema'
import { bookRepository } from '../repositories/book.repository'
import { catalogPluginRepository } from '../repositories/catalog-plugin.repository'
import { userRepository } from '../repositories/user.repository'
import { AppError } from '../utils/errors'
import { logger } from '../utils/logger'
import { audit } from './admin-audit'
import { authSessionService } from './auth-session.service'
import { storageService } from './storage.service'
import { subscriptionTierService } from './subscription-tier.service'

export class AdminService {
  /** Проверка, что пользователь — админ */
  async assertAdmin(userId: number, database: DatabaseExecutor = db) {
    const user = await userRepository.findById(userId, database)

    if (!user || user.role !== ROLES.ADMIN) {
      throw new AppError(403, ERROR_CODES.AUTH.FORBIDDEN, 'Forbidden')
    }
  }

  async getStats(userId: number) {
    await this.assertAdmin(userId)

    const [totalUsers, totalBooks, pendingPlugins, pendingBooks] = await Promise.all([
      userRepository.count(),
      bookRepository.count(),
      catalogPluginRepository.countPending(),
      bookRepository.countPendingPublic(),
    ])

    return {
      totalUsers,
      totalBooks,
      pendingPlugins,
      pendingBooks,
    }
  }

  async listUsers(userId: number, opts: { page?: number, limit?: number, search?: string }) {
    await this.assertAdmin(userId)

    const page = Math.max(1, opts.page || 1)
    const limit = Math.max(1, Math.min(100, opts.limit || 20))
    const offset = (page - 1) * limit

    const { users, total } = await userRepository.list({ limit, offset, search: opts.search })

    return {
      data: users,
      total,
      page,
      limit,
    }
  }

  async getUserDetail(adminUserId: number, targetUserId: number) {
    await this.assertAdmin(adminUserId)

    const user = await userRepository.findById(targetUserId)

    if (!user) {
      throw new AppError(404, ERROR_CODES.USER.NOT_FOUND, 'User not found')
    }

    const usedBooks = await userRepository.getUsedBooksCount(user.id, user.periodStart)

    return {
      ...user,
      passwordHash: undefined,
      usedBooks,
      usedTokens: user.usedTokens,
    }
  }

  async createUser(adminUserId: number, data: { username: string, password: string, role?: string, email?: string | null, subscriptionTier?: string, tokenLimit?: number | null, bookLimit?: number | null }) {
    await this.assertAdmin(adminUserId)

    const existing = await userRepository.findByUsername(data.username)

    if (existing) {
      throw new AppError(400, ERROR_CODES.AUTH.USER_ALREADY_EXISTS, 'User already exists')
    }

    if (data.email) {
      const emailExists = await userRepository.findByEmail(data.email)

      if (emailExists) {
        throw new AppError(400, ERROR_CODES.AUTH.EMAIL_ALREADY_EXISTS, 'Email already exists')
      }
    }

    const passwordHash = await Bun.password.hash(data.password)

    const user = await db.transaction(async (tx) => {
      await subscriptionTierService.assertAssignable(data.subscriptionTier, tx)
      const [created] = await tx.insert(users).values({
        username: data.username,
        passwordHash,
        email: data.email || null,
        role: data.role || ROLES.USER,
        subscriptionTier: data.subscriptionTier || 'free',
        tokenLimit: data.tokenLimit === undefined ? 100000 : data.tokenLimit,
        bookLimit: data.bookLimit === undefined ? 3 : data.bookLimit,
      }).returning()
      await audit(
        tx,
        adminUserId,
        'user',
        created.id,
        'create',
        {},
        created,
      )

      return created
    })

    logger.info(`[Admin] User "${data.username}" created by admin ${adminUserId}`)

    return { success: true, user: { ...user, passwordHash: undefined } }
  }

  async updateUser(adminUserId: number, targetUserId: number, data: { role?: string, subscriptionTier?: string, tokenLimit?: number | null, bookLimit?: number | null, username?: string, email?: string | null, password?: string }) {
    await this.assertAdmin(adminUserId)

    const user = await userRepository.findById(targetUserId)

    if (!user) {
      throw new AppError(404, ERROR_CODES.USER.NOT_FOUND, 'User not found')
    }

    // Защита: нельзя менять роль последнему админу
    if (data.role && data.role !== ROLES.ADMIN && user.role === ROLES.ADMIN) {
      const adminCount = await userRepository.countByRole(ROLES.ADMIN)

      if (adminCount <= 1) {
        throw new AppError(400, ERROR_CODES.USER.CANNOT_DEMOTE_LAST_ADMIN, 'Cannot demote last admin')
      }
    }

    const updateData: Record<string, unknown> = {}

    function applyAccountSettings() {
      if (data.role !== undefined) {
        const allowedRoles = Object.values(ROLES) as string[]

        if (!allowedRoles.includes(data.role)) {
          throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, `Invalid role: ${data.role}`)
        }

        updateData.role = data.role
      }

      if (data.subscriptionTier !== undefined)
        updateData.subscriptionTier = data.subscriptionTier

      if (data.tokenLimit !== undefined)
        updateData.tokenLimit = data.tokenLimit

      if (data.bookLimit !== undefined)
        updateData.bookLimit = data.bookLimit
    }

    applyAccountSettings()

    async function applyIdentityFields() {
      if (data.username !== undefined) {
        const existing = await userRepository.findByUsername(data.username)

        if (existing && existing.id !== targetUserId) {
          throw new AppError(400, ERROR_CODES.AUTH.USER_ALREADY_EXISTS, 'User already exists')
        }

        updateData.username = data.username
      }

      if (data.email !== undefined) {
        if (data.email) {
          const existingEmail = await userRepository.findByEmail(data.email)

          if (existingEmail && existingEmail.id !== targetUserId) {
            throw new AppError(400, ERROR_CODES.AUTH.EMAIL_ALREADY_EXISTS, 'Email already exists')
          }
        }

        updateData.email = data.email
      }
    }

    await applyIdentityFields()

    const passwordChanged = Boolean(data.password)

    if (data.password !== undefined && data.password) {
      updateData.passwordHash = await Bun.password.hash(data.password)
    }

    if (Object.keys(updateData).length === 0) {
      throw new AppError(400, ERROR_CODES.SYSTEM.NO_DATA_TO_UPDATE, 'No data to update')
    }

    const updated = await db.transaction(async (tx) => {
      await subscriptionTierService.assertAssignable(data.subscriptionTier, tx)
      const before = await tx.query.users.findFirst({ where: eq(users.id, targetUserId) })
      const [after] = await tx.update(users).set(updateData).where(eq(users.id, targetUserId)).returning()

      if (!before || !after)
        throw new AppError(404, ERROR_CODES.USER.NOT_FOUND, 'User not found')

      await audit(
        tx,
        adminUserId,
        'user',
        targetUserId,
        'update',
        before,
        { ...after, passwordChanged: passwordChanged || undefined, emailChanged: before.email !== after.email || undefined },
      )

      return after
    })

    if (passwordChanged) {
      await authSessionService.revokeAllForUser(targetUserId)
    }

    logger.info(`[Admin] User ${targetUserId} updated by admin ${adminUserId}: ${Object.keys(updateData).join(', ')}`)

    return { success: true, user: updated ? { ...updated, passwordHash: undefined } : null }
  }

  async deleteUser(adminUserId: number, targetUserId: number) {
    await this.assertAdmin(adminUserId)

    if (targetUserId === adminUserId) {
      throw new AppError(400, ERROR_CODES.USER.CANNOT_DELETE_SELF, 'Cannot delete self')
    }

    const user = await userRepository.findById(targetUserId)

    if (!user) {
      throw new AppError(404, ERROR_CODES.USER.NOT_FOUND, 'User not found')
    }

    if (user.role === ROLES.ADMIN) {
      const adminCount = await userRepository.countByRole(ROLES.ADMIN)

      if (adminCount <= 1) {
        throw new AppError(400, ERROR_CODES.USER.CANNOT_DELETE_LAST_ADMIN, 'Cannot delete last admin')
      }
    }

    await db.transaction(async (tx) => {
      const [deleted] = await tx.delete(users).where(eq(users.id, targetUserId)).returning()

      if (deleted) {
        await audit(
          tx,
          adminUserId,
          'user',
          targetUserId,
          'delete',
          deleted,
          {},
        )
      }
    })
    logger.info(`[Admin] User ${targetUserId} ("${user.username}") deleted by admin ${adminUserId}`)

    return { success: true }
  }

  async listPendingBooks(userId: number) {
    await this.assertAdmin(userId)

    return bookRepository.findPendingPublic()
  }

  async listPublicBooks(userId: number, opts: { page?: number, limit?: number, search?: string }) {
    await this.assertAdmin(userId)

    return bookRepository.findPublicBooks(opts)
  }

  async deleteBook(adminUserId: number, bookId: number) {
    await this.assertAdmin(adminUserId)

    const book = await bookRepository.getBookForDeletion(bookId)

    if (!book) {
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')
    }

    await db.transaction(async (tx) => {
      const [deleted] = await tx.delete(books).where(eq(books.id, bookId)).returning()

      if (deleted) {
        await audit(
          tx,
          adminUserId,
          'book',
          bookId,
          'delete',
          deleted,
          {},
        )
      }
    })

    try {
      if (book.filePath) {
        const folderName = path.basename(book.filePath)
        await storageService.deleteFolder(`books/${folderName}`)
      }

      if (book.coverUrl && book.coverUrl.startsWith('/api/uploads/covers/')) {
        const coverFilename = book.coverUrl.slice('/api/uploads/covers/'.length)

        if (coverFilename && !coverFilename.includes('/') && !coverFilename.includes('..'))
          await storageService.deleteFile(`covers/${coverFilename}`)
      }
    }
    catch (err: unknown) {
      logger.warn(err as Error, `[File Delete Warning] Не удалось удалить файлы книги:`)
    }

    logger.info(`[Admin] Book ${bookId} deleted by admin ${adminUserId}`)

    return { success: true }
  }

  async setBookPublicStatus(adminUserId: number, bookId: number, { status, revision, reason }: BookReviewDecision) {
    const newIsPublic = status === 'approved'
    const storedStatus = newIsPublic ? 'public' : 'rejected'

    await db.transaction(async (tx) => {
      await this.assertAdmin(adminUserId, tx)
      const before = await tx.query.books.findFirst({ where: eq(books.id, bookId) })

      if (!before)
        throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

      const pending = and(eq(books.publicStatus, 'pending'), eq(books.isPublic, false))
      const eligible = newIsPublic ? pending : or(pending, eq(books.isPublic, true))
      const [after] = await tx.update(books)
        .set({ publicStatus: storedStatus, isPublic: newIsPublic, reviewRevision: revision + 1 })
        .where(and(eq(books.id, bookId), eq(books.reviewRevision, revision), eligible))
        .returning()

      if (!after)
        throw new AppError(409, ERROR_CODES.BOOK.STALE_REVIEW, 'Книга или заявка изменилась. Откройте проверку заново.')

      await audit(
        tx,
        adminUserId,
        'book',
        bookId,
        status,
        before,
        after,
        reason,
      )
    })

    logger.info(`[Admin] Book ${bookId} public status set to "${storedStatus}" by admin ${adminUserId}`)

    return { success: true, bookId, publicStatus: storedStatus, isPublic: newIsPublic }
  }
}

export const adminService = new AdminService()
