import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)
type Win = { __frameloom: unknown }

async function library(page: Page) {
  await open(page, '/library')
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible()
}

test('library: AI voiceovers are grouped under their video and deleted with it', async ({ page }) => {
  test.setTimeout(180_000)
  await page.addInitScript(() => {
    localStorage.setItem('frameloom:ai', 'mock')
    localStorage.setItem('frameloom:transcriber', 'mock')
  })
  await signUp(page)
  await library(page)
  await page.getByTestId('library-input').setInputFiles([fx('still.png')])
  await expect(page.getByTestId('library-card')).toHaveCount(1, { timeout: 30_000 })

  // A script-to-video draft records one voiceover per scene (the test voice).
  await open(page, '/ai/script')
  await page.getByLabel('What is the video about?').fill('Cold brew for busy commuters')
  await page.getByTestId('write-script').click()
  await expect(page.getByTestId('scene')).toHaveCount(3, { timeout: 30_000 })
  await page.getByTestId('build-video').click()
  await expect(page).toHaveURL(/\/edit\//, { timeout: 90_000 })
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await expect(page.getByTestId('save-state')).toHaveText(/Saved/, { timeout: 30_000 })

  // The library shows only uploaded media; the voiceovers sit behind "AI-generated", under the video.
  await library(page)
  await expect(page.getByTestId('library-card')).toHaveCount(1)
  await expect(page.getByTestId('library-card')).toContainText('still.png')
  await expect(page.getByTestId('show-generated')).toContainText('3')
  await page.getByTestId('show-generated').click()
  const group = page.getByTestId('generated-group')
  await expect(group).toHaveCount(1)
  await expect(group).toContainText('All about Cold brew for busy commuters')
  await expect(group).toContainText('3 voiceovers')
  await group.getByRole('button', { name: /Show files/ }).click()
  await expect(group.getByRole('listitem')).toHaveCount(3)

  // Deleting the video for good deletes its voiceovers; the uploaded image stays.
  await open(page, '/projects')
  await page.getByRole('button', { name: /More actions for All about Cold brew/ }).click()
  await page.getByRole('menuitem', { name: 'Move to trash' }).click()
  await expect(page.getByText('Moved 1 video to the trash')).toBeVisible()
  // In the trash the video can come back, so its voiceovers are kept.
  await library(page)
  await expect(page.getByTestId('show-generated')).toContainText('3')
  await open(page, '/projects?trash=true')
  await page.getByRole('button', { name: /More actions for All about Cold brew/ }).click()
  await page.getByRole('menuitem', { name: 'Delete forever' }).click()
  await page.getByTestId('confirm-purge').click()
  await expect(page.getByTestId('empty-projects')).toContainText('Trash is empty')
  await library(page)
  await expect(page.getByTestId('library-card')).toHaveCount(1)
  await expect(page.getByTestId('show-generated')).toHaveCount(0)
})
