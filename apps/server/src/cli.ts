/// <reference types="@types/bun" />

import { eq } from 'drizzle-orm'
import { ROLES } from './constants/roles'
import { client, db } from './db'
import * as schema from './db/schema'
import { subscriptionTierService } from './services/subscription-tier.service'
import { logger } from './utils/logger'

const [, , command, username, arg3, arg4] = process.argv

async function deleteUser() {
  if (!username) {
    logger.error('❌ Использование: bun cli.ts delete <username>')

    return
  }

  const existing = await db.query.users.findFirst({ where: eq(schema.users.username, username) })

  if (!existing) {
    logger.error(`❌ Пользователь ${username} не найден!`)

    return
  }

  await db.delete(schema.users).where(eq(schema.users.id, existing.id))
  logger.info(`✅ Пользователь ${username} успешно удален!`)
}

async function changeRole() {
  const role = arg3

  if (!username || !role) {
    logger.error('❌ Использование: bun cli.ts role <username> <role>')

    return
  }

  const allowedRoles = Object.values(ROLES) as string[]

  if (!allowedRoles.includes(role)) {
    logger.error(`❌ Недопустимая роль "${role}". Доступные роли: ${allowedRoles.join(', ')}`)

    return
  }

  const existing = await db.query.users.findFirst({ where: eq(schema.users.username, username) })

  if (!existing) {
    logger.error(`❌ Пользователь ${username} не найден!`)

    return
  }

  await db.update(schema.users).set({ role }).where(eq(schema.users.id, existing.id))
  logger.info(`✅ Роль для пользователя ${username} успешно изменена на ${role}!`)
}

async function updateLimits() {
  if (!username || !arg3) {
    logger.error('❌ Использование: bun cli.ts limit <username> <token_limit> [book_limit]')
    logger.error('   Пример: bun cli.ts limit admin 10_000_000 50')
    logger.error('   Для отключения лимита укажите "null" или "none": bun cli.ts limit admin null null')

    return
  }

  const existing = await db.query.users.findFirst({ where: eq(schema.users.username, username) })

  if (!existing) {
    logger.error(`❌ Пользователь ${username} не найден!`)

    return
  }

  const tokenLimit = (arg3 === 'null' || arg3 === 'none') ? null : Number.parseInt(arg3, 10)
  const bookLimit = arg4 === undefined
    ? undefined
    : ((arg4 === 'null' || arg4 === 'none') ? null : Number.parseInt(arg4, 10))

  if (tokenLimit !== null && Number.isNaN(tokenLimit)) {
    logger.error('❌ Лимит токенов должен быть числом или "null"/"none"')

    return
  }

  if (bookLimit !== undefined && bookLimit !== null && Number.isNaN(bookLimit)) {
    logger.error('❌ Лимит книг должен быть числом или "null"/"none"')

    return
  }

  const updatePayload: Partial<typeof schema.users.$inferInsert> = { tokenLimit }

  if (bookLimit !== undefined)
    updatePayload.bookLimit = bookLimit

  await db.update(schema.users).set(updatePayload).where(eq(schema.users.id, existing.id))

  logger.info(`✅ Лимиты для пользователя ${username} успешно обновлены!`)
  logger.info(`   Новый лимит токенов: ${tokenLimit === null ? 'Безлимитно (null)' : tokenLimit.toLocaleString()}`)

  if (bookLimit !== undefined) {
    logger.info(`   Новый лимит книг: ${bookLimit === null ? 'Безлимитно (null)' : bookLimit}`)
  }
}

async function changePassword() {
  const password = arg3

  if (!username || !password) {
    logger.error('❌ Использование: bun cli.ts passwd <username> <new_password>')

    return
  }

  const existing = await db.query.users.findFirst({ where: eq(schema.users.username, username) })

  if (!existing) {
    logger.error(`❌ Пользователь ${username} не найден!`)

    return
  }

  const passwordHash = await Bun.password.hash(password)
  await db.update(schema.users).set({ passwordHash }).where(eq(schema.users.id, existing.id))
  await db.delete(schema.authSessions).where(eq(schema.authSessions.userId, existing.id))
  logger.info(`✅ Пароль для пользователя ${username} успешно изменен (все активные сессии отозваны)!`)
}

async function addUser() {
  const password = arg3

  if (!username || !password) {
    logger.error('❌ Использование: bun cli.ts add <username> <password>')

    return
  }

  const existing = await db.query.users.findFirst({ where: eq(schema.users.username, username) })

  if (existing) {
    logger.error(`❌ Пользователь ${username} уже существует!`)

    return
  }

  const passwordHash = await Bun.password.hash(password)
  await db.insert(schema.users).values({
    username,
    passwordHash,
  })
  logger.info(`✅ Пользователь ${username} успешно добавлен!`)
}

async function updateTier() {
  const tierId = arg3?.trim()

  if (!username || !tierId)
    throw new Error('Использование: bun src/cli.ts tier <username> <tier_id>')

  const tier = await db.transaction(async (tx) => {
    const selected = await subscriptionTierService.findById(tierId, tx)

    if (!selected)
      throw new Error(`Тариф «${tierId}» не найден`)

    const [user] = await tx.update(schema.users).set({
      subscriptionTier: selected.id,
      tokenLimit: selected.dailyTokenLimit,
      bookLimit: selected.dailyBookLimit,
    }).where(eq(schema.users.username, username)).returning({ id: schema.users.id })

    if (!user)
      throw new Error(`Пользователь ${username} не найден`)

    return selected
  })

  logger.info(`✅ Подписка для пользователя ${username} изменена на "${tier.id}"!`)
  logger.info(`   Обновлены лимиты: токены = ${tier.dailyTokenLimit?.toLocaleString() ?? '∞'}, книги = ${tier.dailyBookLimit ?? '∞'}`)
}

async function main() {
  if (command === 'list') {
    const users = await db.query.users.findMany()
    logger.info('--- Список пользователей ---')
    users.forEach(u => logger.info(`ID: ${u.id} | Логин: ${u.username} | Роль: ${u.role} | Тариф: ${u.subscriptionTier || 'free'} | Токены: ${u.usedTokens}/${u.tokenLimit ?? '∞'} | Книги: ${u.bookLimit ?? '∞'} | Создан: ${u.createdAt}`))

    return
  }

  if (command === 'tier') {
    return await updateTier()
  }

  if (command === 'add') {
    return await addUser()
  }

  if (command === 'passwd') {
    return await changePassword()
  }

  if (command === 'limit') {
    return await updateLimits()
  }

  if (command === 'role') {
    return await changeRole()
  }

  if (command === 'del' || command === 'delete' || command === 'rm') {
    return await deleteUser()
  }

  logger.info(`
Использование CLI:
  bun cli.ts list                              - Показать всех пользователей
  bun cli.ts add <username> <password>         - Добавить нового пользователя
  bun cli.ts passwd <username> <new_password>  - Изменить пароль пользователя
  bun cli.ts limit <username> <tokens> [books] - Изменить лимиты токенов и книг (null/none для отключения)
  bun cli.ts tier <username> <tier_id>         - Назначить тариф и его текущие лимиты
  bun cli.ts role <username> <role>            - Изменить роль пользователя
  bun cli.ts delete <username>                 - Удалить пользователя
  `)
}

main().then(() => {
  client.close()
  process.exit(0)
}).catch((err) => {
  logger.error(err, 'Ошибка:')
  client.close()
  process.exit(1)
})
