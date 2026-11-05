import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)
type Win = { __frameloom: { doc: { id: string; assets: Record<string, unknown> } } }

function cspErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to (load|execute|connect|create)/i.test(m.text())) errors.push(m.text())
  })
  return errors
}

test('security headers, sandboxed media and no CSP violations in the editor', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = cspErrors(page)
  const res = await page.goto('/sign-in')
  const h = res!.headers()
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(h['x-content-type-options']).toBe('nosniff')
  expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin')

  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill('Headers')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 })

  // Media is served with a safe type inside a sandbox.
  const assetId = await page.evaluate(() => Object.keys((window as unknown as Win).__frameloom.doc.assets)[0]!)
  const media = await page.request.get(`/api/media/${assetId}`, { headers: { range: 'bytes=0-15' } })
  expect(media.status()).toBe(206)
  expect(media.headers()['content-type']).toBe('video/mp4')
  expect(media.headers()['content-security-policy']).toContain('sandbox')

  await page.getByTestId('open-export').click()
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})

test('sign-in is rate limited per account', async ({ page, browser }) => {
  const u = await signUp(page)
  const other = await (await browser.newContext()).newPage()
  // Limits use fixed one-minute windows, so guess until the limiter answers 429.
  let status = 0
  for (let i = 0; i < 25 && status !== 429; i++)
    status = (
      await other.request.post('/api/auth/sign-in/email', {
        data: { email: u.email, password: `wrong-${i}-password` },
        headers: { origin: 'http://localhost:3000' },
      })
    ).status()
  expect(status).toBe(429)
  await open(other, '/sign-in')
  await other.getByLabel('Email').fill(u.email)
  await other.getByLabel('Password', { exact: true }).fill(u.password)
  await other.getByRole('button', { name: 'Sign in' }).click()
  await expect(other.getByText('Too many attempts. Wait a minute and try again.')).toBeVisible()
  // The account's existing session is unaffected.
  await open(page, '/')
  await expect(page.getByRole('heading', { name: 'What are we making today?' })).toBeVisible()
})

test('daily maintenance empties trash older than 30 days, and only that', async ({ page }) => {
  await signUp(page)
  for (const name of ['Old cut', 'Keeper']) {
    await open(page, '/projects?new=true')
    await page.getByLabel('Name').fill(name)
    await page.getByRole('button', { name: 'Create project' }).click()
    await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  }
  await open(page, '/projects')
  await page.getByRole('checkbox', { name: 'Select Old cut' }).check()
  await page.getByTestId('bulk-trash').click()
  await expect(page.getByTestId('project-card')).toHaveCount(1)

  // Today: nothing is old enough.
  let r = await page.request.post('/api/dev/maintenance', { data: { days: 0 } })
  expect((await r.json()).trashed).toBe(0)
  // 31 days later: the trashed project is gone for good; the other one stays.
  r = await page.request.post('/api/dev/maintenance', { data: { days: 31 } })
  expect((await r.json()).trashed).toBe(1)
  // Open the trash directly (?trash=true); clicking the chip can land before hydration under load.
  await open(page, '/projects?trash=true')
  await expect(page.getByRole('heading', { name: 'Trash', level: 1 })).toBeVisible()
  await expect(page.getByTestId('empty-projects')).toContainText('Trash is empty')
  await page.getByRole('link', { name: 'All projects' }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(1)
})

test('uncaught browser errors are reported once each', async ({ page }) => {
  // Use the fetch fallback: Playwright cannot read sendBeacon bodies.
  await page.addInitScript(() => Object.defineProperty(navigator, 'sendBeacon', { value: undefined }))
  await open(page, '/sign-in')
  const reports: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/api/errors')) reports.push(r.postData() ?? '')
  })
  const response = page.waitForResponse((r) => r.url().endsWith('/api/errors'))
  await page.evaluate(() => {
    setTimeout(() => {
      throw new TypeError('probe: something broke')
    })
    setTimeout(() => {
      throw new TypeError('probe: something broke')
    })
  })
  expect((await response).status()).toBe(204)
  await page.waitForTimeout(500)
  expect(reports).toHaveLength(1)
  expect(JSON.parse(reports[0]!)).toMatchObject({
    name: 'TypeError',
    message: 'probe: something broke',
    url: '/sign-in',
  })
  // Junk is refused.
  expect((await page.request.post('/api/errors', { data: { nope: 1 } })).status()).toBe(400)
})
