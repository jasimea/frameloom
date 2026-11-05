import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

type Win = { __frameloom: unknown }

test('visitors see the welcome page, pricing and help', async ({ page }) => {
  await open(page, '/')
  await expect(page).toHaveURL(/\/welcome/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit video by talking to it')
  // Prices come from the same plan table the app enforces.
  await expect(page.getByTestId('price-free')).toContainText('$0')
  await expect(page.getByTestId('price-pro')).toContainText('$15')
  await expect(page.getByTestId('price-pro')).toContainText('4K export, no watermark')

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Help' }).click()
  await expect(page.getByRole('heading', { name: 'How can we help?' })).toBeVisible()
  await page.getByLabel('Search help').fill('backup codes')
  await expect(page.getByTestId('help-article')).toHaveCount(1)
  await expect(page.getByTestId('help-article')).toContainText('Keep your account safe')
  await page.getByLabel('Search help').fill('zzzz')
  await expect(page.getByTestId('help-empty')).toBeVisible()

  // Deep links still go to sign-in.
  await open(page, '/library')
  await expect(page).toHaveURL(/\/sign-in\?redirect=/)
  await open(page, '/welcome')
  await page.getByRole('link', { name: 'Start free' }).first().click()
  await expect(page).toHaveURL(/\/sign-up/)
})

/** Pick a home mode; retry until it shows as selected (a click can land before hydration under load). */
async function pickMode(page: Page, name: string) {
  const b = page.getByRole('button', { name })
  await expect(async () => {
    await b.click()
    await expect(b).toHaveAttribute('aria-pressed', 'true', { timeout: 1000 })
  }).toPass({ timeout: 20_000 })
}

test('home hands the idea to Script to video, and the other modes go to their tools', async ({ page }) => {
  await signUp(page)
  await page.getByTestId('generate-draft').click()
  await expect(page.getByText('Describe the video you want first.')).toBeVisible()

  await page.getByLabel('Describe your video').fill('A 30 second reel about sourdough')
  await page.getByTestId('home-aspect').click() // 9:16 → 16:9
  await page.getByTestId('home-length').click() // 30 → 60
  await page.getByTestId('generate-draft').click()
  await expect(page).toHaveURL(/\/ai\/script/)
  await expect(page.getByLabel('What is the video about?')).toHaveValue('A 30 second reel about sourdough')
  await expect(page.getByLabel('Video length')).toContainText('60 seconds')
  await expect(page.getByLabel('Aspect ratio')).toContainText('16:9')

  await open(page, '/')
  await pickMode(page, 'Long video to shorts')
  await page.getByTestId('generate-draft').click()
  await expect(page).toHaveURL(/\/ai\/shorts/)
  await open(page, '/')
  await pickMode(page, 'Edit my footage')
  await page.getByTestId('generate-draft').click()
  await expect(page).toHaveURL(/\/projects\?new=true/)
})

test('get started tracks real progress and opens the editor tour', async ({ page }) => {
  await signUp(page)
  const card = page.getByTestId('get-started')
  await expect(card).toContainText('0 of 4 done')

  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill('Tour')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await open(page, '/')
  await expect(card).toContainText('1 of 4 done')
  await expect(page.getByTestId('get-started-project')).toHaveAttribute('data-done', 'true')

  await card.getByRole('link', { name: 'Show me around the editor' }).click()
  const tour = page.getByTestId('editor-tour')
  await expect(tour).toBeVisible()
  await expect(tour.getByRole('heading')).toHaveText('Add and style')
  await expect(tour.getByRole('heading')).toBeFocused()
  const total = Number((await tour.getByText(/^1 of \d+$/).textContent())!.split(' of ')[1])
  for (let i = 1; i < total; i++) await tour.getByRole('button', { name: 'Next' }).click()
  await expect(tour.getByRole('heading')).toHaveText('Export')
  await tour.getByRole('button', { name: 'Done' }).click()
  await expect(tour).toHaveCount(0)
  await expect(page).not.toHaveURL(/tour=/)

  // It can be hidden for good.
  await open(page, '/')
  await card.getByRole('button', { name: 'Hide Get started' }).click()
  await expect(card).toHaveCount(0)
  await page.reload()
  await page.locator('html[data-hydrated="true"]').waitFor()
  await expect(page.getByRole('heading', { name: 'Quick tools' })).toBeVisible()
  await expect(card).toHaveCount(0)
})
