/* eslint-disable antfu/no-top-level-await */

import fs from 'node:fs/promises'
import path from 'node:path'
import { isMainThread } from 'node:worker_threads'
import { createClient } from '@libsql/client'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { catalogClient, initCatalogDb } from '~/db/catalog'
import {
  ADMIN_PASSWORD,
  ADMIN_USERNAME,
  BOOKS_PATH,
  CATALOG_DATABASE_URL,
  COVERS_PATH,
  DATABASE_AUTH_TOKEN,
  DATABASE_URL,
  DB_PATH,
  UPLOAD_STORAGE,
  UPLOADS_PATH,
} from '../config'
import { ROLES } from '../constants/roles'
import { logger } from '../utils/logger'
import { backfillBookSearch } from './book-search'
import * as schema from './schema'

const dbDir = path.dirname(DB_PATH)

// Создаем директории для БД и временной обработки файлов загрузки
await fs.mkdir(dbDir, { recursive: true })
await fs.mkdir(BOOKS_PATH, { recursive: true })

// Внутренние папки постоянного хранения файлов создаем только для локального хранилища
if (UPLOAD_STORAGE === 'local') {
  await fs.mkdir(COVERS_PATH, { recursive: true })
  await fs.mkdir(path.join(UPLOADS_PATH, 'avatars'), { recursive: true })
}

/**
 * ============================================================================
 * 1. ИНИЦИАЛИЗАЦИЯ ПОДКЛЮЧЕНИЯ
 * ============================================================================
 */
export const client = createClient({ url: DATABASE_URL, authToken: DATABASE_AUTH_TOKEN })

if (DATABASE_URL.startsWith('file:')) {
  await client.execute('PRAGMA journal_mode = WAL')
  await client.execute('PRAGMA synchronous = NORMAL')
  await client.execute('PRAGMA busy_timeout = 5000')
  await client.execute('PRAGMA cache_size = -64000')
  await client.execute('PRAGMA temp_store = MEMORY')
}

await client.execute('PRAGMA foreign_keys = ON')

export const db = drizzle(client, { schema, logger: false })
export type DatabaseExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * ============================================================================
 * 2. АВТОМАТИЧЕСКАЯ СИНХРОНИЗАЦИЯ БАЗЫ ДАННЫХ И ДЕФОЛТНЫЙ ЮЗЕР
 * ============================================================================
 */
async function ensureAdmin() {
  try {
    const adminExists = await db.query.users.findFirst({ where: eq(schema.users.id, 1) })

    if (!adminExists) {
      logger.info('👤 Default admin user not found. Creating one...')
      const passwordHash = await Bun.password.hash(ADMIN_PASSWORD)

      await db.insert(schema.users).values({
        id: 1,
        username: ADMIN_USERNAME,
        passwordHash,
        role: ROLES.ADMIN,
        tokenLimit: null,
        bookLimit: null,
      })
      logger.info(`👤 Default Admin user created (Username: ${ADMIN_USERNAME}).`)
    }
  }
  catch (e) {
    logger.error(e, '⚠️ Could not check/create admin user:')
  }
}

async function initializeCatalog() {
  try {
    logger.info(`🗄️  Catalog Database initialized at ${CATALOG_DATABASE_URL}`)
    await initCatalogDb()

    const deckRes = await catalogClient.execute('SELECT count(*) as count FROM official_decks')
    const wordRes = await catalogClient.execute('SELECT count(*) as count FROM official_deck_words')

    const decksCount = Number(deckRes.rows[0]?.count || 0)
    const wordsCount = Number(wordRes.rows[0]?.count || 0)

    if (decksCount > 0) {
      logger.info(`✅ Catalog database verified: found ${decksCount} decks and ${wordsCount} words.`)
    }
    else {
      logger.info(`✅ Catalog database verified (Empty).`)
      logger.info(`💡 Tip: Run 'bun run deck:seed' to populate the catalog with standard decks.`)
    }
  }
  catch (e) {
    logger.error(e, '❌ Failed to setup catalog database tables:')
  }
}

export const databaseReady = (async () => {
  // Запускаем миграции только если скрипт запущен напрямую как API сервер (через index.ts)
  const isMainServer = Bun.main && path.basename(Bun.main) === 'index.ts'

  if (isMainThread && isMainServer) {
    logger.info('🔄 Checking and applying database migrations...')

    try {
      await migrate(db, { migrationsFolder: new URL('./migrations', import.meta.url).pathname })
      await backfillBookSearch(db)
      logger.info('✅ Database migrations applied successfully.')
    }
    catch (e) {
      logger.error(e, '❌ Failed to apply database migrations:')
      process.exit(1)
    }

    await initializeCatalog()

    await ensureAdmin()

    try {
      const { subscriptionTierService } = await import('../services/subscription-tier.service')
      await subscriptionTierService.seedIfEmpty()
    }
    catch (e) {
      logger.error(e, '⚠️ Could not seed subscription tiers:')
    }

    logger.info(`🗄️ Main Database initialized at ${DATABASE_URL}`)
  }
})().catch((err) => {
  logger.error(err, '❌ Critical error during database initialization:')
  process.exit(1)
})

async function closeDatabase(connection: typeof client, url: string, label: string): Promise<void> {
  try {
    if (url.startsWith('file:')) {
      const { rows } = await connection.execute('PRAGMA wal_checkpoint(TRUNCATE)')

      if (Number(rows[0]?.busy) !== 0)
        throw new Error(`SQLite WAL checkpoint did not complete for ${label}`)

      const journal = await connection.execute('PRAGMA journal_mode = DELETE')

      if (journal.rows[0]?.journal_mode !== 'delete')
        throw new Error(`SQLite journal mode could not switch to DELETE for ${label}`)
    }
  }
  finally {
    connection.close()
  }
}

export async function closeDatabases(): Promise<boolean> {
  const results = await Promise.allSettled([
    closeDatabase(client, DATABASE_URL, 'main DB'),
    closeDatabase(catalogClient, CATALOG_DATABASE_URL, 'catalog DB'),
  ])

  for (const result of results) {
    if (result.status === 'rejected')
      logger.error(result.reason, 'Failed to checkpoint or close a database')
  }

  return results.every(result => result.status === 'fulfilled')
}
