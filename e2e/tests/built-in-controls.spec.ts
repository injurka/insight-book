import { expect, openAsAdmin, test } from '../fixtures'

test('built-in controls at narrow widths', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await page.addInitScript(() => {
    localStorage.setItem('global-built-in-plugin-overrides', JSON.stringify({
      'chinese-analyzer': true,
      'russian-analyzer': true,
      'grammar-rules': true,
      'dialogue-trainer': true,
    }))
  })
  await openAsAdmin(page)
  await expect(page.locator('.library-view')).toBeVisible()
  for (const id of ['chinese-analyzer', 'russian-analyzer']) {
    await page.evaluate((id) => {
      localStorage.setItem('insight-book:plugin-' + id + ':history-v1', JSON.stringify([{ id: 'one', hanzi: '你好', plainText: 'Привет' }]))
    }, id)
    await page.goto('/plugin/' + id)
    const input = page.locator('.composer textarea')
    await input.fill('Привет')
    await input.press('Shift+Enter')
    await expect(input).toHaveValue('Привет\n')
    await page.getByRole('button', { name: 'Очистить', exact: true }).click()
    await expect(input).toHaveValue('')
    await page.getByRole('button', { name: 'История', exact: true }).click()
    const remove = page.getByRole('button', { name: /^Удалить запись/ })
    await remove.press('Enter')
    await expect(remove).toHaveCount(0)
  }
  await page.goto('/plugin/grammar-rules')
  const filters = page.getByRole('button', { name: 'Фильтры', exact: true })
  await filters.click()
  await page.getByRole('combobox', { name: 'Уровень' }).click()
  await page.getByRole('option', { name: /A1/ }).first().click()
  await filters.click()
  await expect(filters).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('tab').nth(1).click()
  await expect(page.getByRole('progressbar').first()).toBeVisible()

  await page.goto('/plugin/dialogue-trainer')
  await page.getByRole('combobox', { name: 'Популярные сценарии' }).click()
  await page.getByRole('option', { name: 'Заселение в отель' }).click()
  await expect(page.locator('.sub-topic')).toContainText('Заселение в отель')
  await page.getByRole('button', { name: 'Действия' }).click()
  const volume = page.getByRole('slider', { name: 'Громкость' })
  await volume.press('Home')
  await expect(volume).toHaveValue('0')
  await volume.press('End')
  await expect(volume).toHaveValue('100')
})
