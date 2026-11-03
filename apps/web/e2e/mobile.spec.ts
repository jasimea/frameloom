import { expect, test } from '@playwright/test'
import { signUp } from './helpers'

test('mobile: sign up and navigate through the menu sheet', async ({ page }) => {
  await signUp(page)
  await expect(page.locator('aside')).toBeHidden()
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('dialog').getByRole('link', { name: 'Library' }).click()
  await expect(page).toHaveURL(/\/library$/)
  await expect(page.getByRole('dialog')).toBeHidden()
})
