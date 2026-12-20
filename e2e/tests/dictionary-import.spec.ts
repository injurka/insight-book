import { cleanupEnglishWords, expect, openAsAdmin, test } from '../fixtures'

cleanupEnglishWords('offshore')

test('imports a quoted CSV through the mapping preview and preserves the existing word on retry', async ({ page }) => {
  await openAsAdmin(page)
  await page.goto('/dictionary')

  for (const added of [1, 0]) {
    await page.getByRole('button', { name: 'Найти и Импортировать' }).click()
    await page.getByText('Импорт файла', { exact: true }).click()
    await page.locator('.upload-area input[type=file]').setInputFiles({
      name: 'words.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Translation,Word\r\n"морской, прибрежный",offshore'),
    })
    await expect(page.locator('.preview-table tbody tr')).toHaveCount(1)
    await page.getByLabel('Колонка 2').selectOption('word')
    const response = page.waitForResponse(res => res.url().includes('/dictionary/import') && res.request().method() === 'POST')
    await page.getByRole('button', { name: 'Импортировать данные' }).click()
    expect(await (await response).json()).toMatchObject({ success: true, added, updated: 0 })
    await expect(page.locator('.mapping-area')).toHaveCount(0)
    await expect(page.getByText('морской, прибрежный', { exact: true }).first()).toBeVisible()
  }
})
