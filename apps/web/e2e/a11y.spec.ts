import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)
type Win = { __frameloom: unknown }

const PAGES = [
  '/',
  '/projects',
  '/shared',
  '/library',
  '/templates',
  '/brand',
  '/ai/script',
  '/ai/shorts',
  '/ai/transcript',
  '/ai/dub',
  '/settings/profile',
  '/settings/appearance',
  '/settings/notifications',
  '/settings/security',
  '/settings/privacy',
  '/settings/workspace',
  '/settings/members',
  '/settings/billing',
  '/settings/usage',
  '/settings/storage',
  '/settings/ai',
  '/settings/integrations',
]

async function scan(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return r.violations.map((v) => ({
    where,
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.slice(0, 4).map((n) => `${n.target.join(' ')} :: ${n.failureSummary?.split('\n')[1] ?? ''}`),
  }))
}

for (const theme of ['dark', 'light'] as const) {
  test(`accessibility (WCAG 2.1 AA), ${theme} theme`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.addInitScript((t) => localStorage.setItem('frameloom-theme', t), theme)
    const found: Awaited<ReturnType<typeof scan>> = []
    for (const p of ['/welcome', '/help', '/sign-in']) {
      await open(page, p)
      found.push(...(await scan(page, p)))
    }
    await open(page, '/sign-up')
    found.push(...(await scan(page, '/sign-up')))
    await signUp(page)
    for (const p of PAGES) {
      await open(page, p)
      await page.waitForTimeout(300)
      found.push(...(await scan(page, p)))
    }
    // The editor with media on the timeline.
    await open(page, '/projects?new=true')
    await page.getByLabel('Name').fill('A11y')
    await page.getByRole('button', { name: 'Create project' }).click()
    await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
    await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
    await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
    await page.waitForTimeout(500)
    found.push(...(await scan(page, '/edit')))
    // The motion-graphics gallery, then a graphic's inspector.
    await page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Graphics' }).click()
    await expect(page.getByTestId('graphics-panel')).toBeVisible()
    found.push(...(await scan(page, '/edit graphics panel')))
    await page.getByRole('button', { name: 'Add Chat conversation graphic' }).click()
    await expect(page.getByTestId('motion-fields')).toBeVisible()
    found.push(...(await scan(page, '/edit graphic inspector')))
    await page.getByRole('button', { name: 'App: WhatsApp. Change' }).click()
    await expect(page.getByTestId('logo-picker')).toBeVisible()
    found.push(...(await scan(page, '/edit logo picker')))
    await page.keyboard.press('Escape')
    if (found.length) console.log(JSON.stringify(found, null, 1))
    expect(found.map((f) => `${f.where}: ${f.id}`)).toEqual([])
  })
}
