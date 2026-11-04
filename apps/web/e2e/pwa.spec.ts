import { expect, test } from '@playwright/test'
import { signUp } from './helpers'

test('installable app: manifest, icons, service worker and an offline page', async ({ page, context }) => {
  const manifest = await (await page.request.get('/manifest.webmanifest')).json()
  expect(manifest.display).toBe('standalone')
  expect(manifest.start_url).toBe('/')
  const purposes = manifest.icons.map((i: { purpose: string }) => i.purpose)
  expect(purposes).toEqual(expect.arrayContaining(['any', 'maskable']))
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).status()).toBe(200)

  await page.addInitScript(() => localStorage.setItem('frameloom:sw', 'on'))
  await signUp(page)
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  // The worker must control the page before offline navigations are served by it.
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)

  await context.setOffline(true)
  await page.goto('/projects').catch(() => {})
  await expect(page.getByRole('heading', { name: 'You’re offline' })).toBeVisible()
  await context.setOffline(false)
  await page.getByRole('link', { name: 'Try again' }).click()
  await page.locator('html[data-hydrated="true"]').waitFor()
  await expect(page.getByRole('heading', { name: 'What are we making today?' })).toBeVisible()
})
