import { expect, test } from '@playwright/test'
import { open, signUp } from './helpers'

test('sidebar navigation reaches every section', async ({ page }) => {
  await signUp(page)
  const links: [string, RegExp][] = [
    ['Projects', /\/projects$/],
    ['Shared with me', /\/shared$/],
    ['Library', /\/library$/],
    ['Templates', /\/templates$/],
    ['Brand kit', /\/brand$/],
    ['Script to video', /\/ai\/script$/],
    ['Long video to shorts', /\/ai\/shorts$/],
    ['Edit by transcript', /\/ai\/transcript$/],
    ['Translate and dub', /\/ai\/dub$/],
  ]
  const nav = page.locator('aside')
  for (const [label, url] of links) {
    await nav.getByRole('link', { name: label }).click()
    await expect(page).toHaveURL(url)
    await expect(page.getByRole('heading', { level: 1 })).toContainText(label === 'Brand kit' ? 'Brand kit' : label)
  }
  await nav.getByRole('link', { name: 'Home' }).click()
  await expect(page.getByRole('heading', { name: 'What are we making today?' })).toBeVisible()
})

test('theme switches to light and persists after reload', async ({ page }) => {
  await signUp(page)
  await page.locator('aside').getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('link', { name: 'Appearance' }).click()
  await page.getByTestId('theme-light').click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.reload()
  await page.locator('html[data-hydrated="true"]').waitFor()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.getByTestId('theme-dark').click()
  await expect(page.locator('html')).toHaveClass(/dark/)
})

test('profile name can be changed', async ({ page }) => {
  await signUp(page)
  await open(page, '/settings')
  await page.getByLabel('Full name').fill('Mika Kato')
  await page.getByRole('button', { name: 'Save profile' }).click()
  await expect(page.getByText('Profile saved')).toBeVisible()
  await expect(page.getByTestId('user-menu')).toContainText('Mika Kato')
})
