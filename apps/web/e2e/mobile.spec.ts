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

test('mobile: create a project and add media from the phone toolbar', async ({ page }) => {
  const { join } = await import('node:path')
  await signUp(page)
  await page.goto('/projects?new=true')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page).toHaveURL(/\/edit\//)
  await page.waitForFunction(() => !!(window as unknown as { __frameloom?: unknown }).__frameloom)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add media' }).click()
  await (await chooser).setFiles(join(import.meta.dirname, 'fixtures', 'clip-a.mp4'))
  await expect(page.getByTestId('track-video').getByTestId('clip')).toHaveCount(1, { timeout: 20_000 })

  // The phone toolbar switches to the transcript view and back, keeping the preview visible.
  await page.getByRole('button', { name: 'Switch to transcript' }).click()
  await expect(page.getByRole('region', { name: 'Preview' })).toBeVisible()
  await page.getByRole('button', { name: 'Switch to timeline' }).click()
  await expect(page.getByTestId('track-video')).toBeVisible()
})
