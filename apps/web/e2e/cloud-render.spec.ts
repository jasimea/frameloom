import { join } from 'node:path'
import { type Browser, expect, type Page, test } from '@playwright/test'
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny'
import { open, signUp } from './helpers'

/**
 * Cloud render end to end. Test servers run with RENDER_RUNNER=manual, so the test plays the render
 * container: it opens the runner page in a fresh, signed-out browser, exactly as the container's
 * headless Chrome does in production.
 */
const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)
type Win = { __frameloom: unknown }

async function project(page: Page, name: string) {
  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill(name)
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
}

async function runnerFor(page: Page, id: string) {
  const r = await page.request.post('/api/dev/render-url', { data: { id } })
  expect(r.status()).toBe(200)
  return (await r.json()) as { url: string; token: string }
}

async function machine(browser: Browser, url: string) {
  const ctx = await browser.newContext()
  const p = await ctx.newPage()
  // Every request the machine makes should succeed; a stray 401 means it lost its token.
  const failed: string[] = []
  p.on('response', (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`)
  })
  await p.goto(url)
  return { page: p, failed, close: () => ctx.close() }
}

test('cloud render: Pro only, renders the saved project on a machine, download, tokens are scoped', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000)
  await signUp(page)
  await project(page, 'Cloud cut')
  await page.getByTestId('media-input').setInputFiles([fx('clip-a.mp4'), fx('clip-b.mp4')])
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await page.getByRole('button', { name: 'Add clip-b.mp4 to timeline' }).click()
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 })

  // Free: the cloud option is there but locked.
  await page.getByTestId('open-export').click()
  await expect(page.getByRole('radio', { name: 'Cloud' })).toBeDisabled()
  await expect(page.getByTestId('render-on-note')).toContainText('Pro and Team')
  await page.keyboard.press('Escape')

  // Pro: render in the cloud.
  expect((await page.request.post('/api/dev/plan', { data: { plan: 'pro' } })).status()).toBe(200)
  await page.reload()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await page.getByTestId('open-export').click()
  await page.getByRole('radio', { name: 'Cloud' }).click()
  await page.getByRole('radio', { name: '480p' }).click()
  await page.getByTestId('start-export').click()
  const status = page.getByTestId('cloud-render')
  await expect(status).toHaveAttribute('data-status', 'queued')
  const id = (await status.getAttribute('data-render-id'))!

  // It shows in Activity on any page, and survives closing the dialog.
  await status.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByTestId('activity-button').click()
  await expect(page.getByTestId('render-row')).toContainText('Cloud cut')
  await page.keyboard.press('Escape')

  // The machine renders it and uploads the file.
  const { url, token } = await runnerFor(page, id)
  const m = await machine(browser, url)
  // The token leaves the address bar as soon as the page has it.
  await expect.poll(() => m.page.url()).not.toContain('token=')
  await expect(m.page.getByTestId('render-runner-state')).toHaveAttribute('data-status', 'done', { timeout: 120_000 })
  expect(m.failed).toEqual([])
  expect(await m.page.evaluate(() => (window as unknown as { __render?: { status: string } }).__render?.status)).toBe(
    'done',
  )
  await m.close()

  // The editor gets the finished file.
  await page.getByTestId('activity-button').click()
  const row = page.getByTestId('render-row').first()
  await expect(row).toHaveAttribute('data-status', 'done', { timeout: 15_000 })
  await expect(row).toContainText('cloud-cut.mp4')
  await page.keyboard.press('Escape')
  const file = await page.request.get(`/api/renders/${id}/file`)
  expect(file.status()).toBe(200)
  expect(file.headers()['content-disposition']).toContain('cloud-cut.mp4')
  const bytes = await file.body()
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes) })
  expect(Math.abs((await input.computeDuration()) - 7)).toBeLessThan(0.2)
  const v = await input.getPrimaryVideoTrack()
  expect(v?.displayWidth).toBe(480)
  expect(v?.displayHeight).toBe(854)

  // A notification says it's ready.
  await open(page, '/projects')
  await page.getByRole('button', { name: /^Notifications/ }).click()
  await expect(page.getByText(/Your cloud render of “Cloud cut” is ready/)).toBeVisible()
  await page.keyboard.press('Escape')

  // The machine's token stops working once the job is done, and never worked without the header.
  const auth = { authorization: `Bearer ${token}` }
  const anon = await browser.newContext()
  expect((await anon.request.get(`http://localhost:3000/api/renders/${id}`, { headers: auth })).status()).toBe(409)
  expect((await anon.request.get(`http://localhost:3000/api/renders/${id}`)).status()).toBe(401)
  // Signed-out people can't download it either.
  expect((await anon.request.get(`http://localhost:3000/api/renders/${id}/file`)).status()).toBe(401)
  await anon.close()
})

test('cloud render: cancelling stops the machine; tokens only reach the project’s own media', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000)
  await signUp(page)
  expect((await page.request.post('/api/dev/plan', { data: { plan: 'pro' } })).status()).toBe(200)

  // Media from another project, which the render below must not be able to read.
  await project(page, 'Other')
  await page.getByTestId('media-input').setInputFiles(fx('clip-b.mp4'))
  await page.getByRole('button', { name: 'Add clip-b.mp4 to timeline' }).click()
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 })
  const otherAsset = await page.evaluate(
    () => Object.keys((window as unknown as { __frameloom: { doc: { assets: object } } }).__frameloom.doc.assets)[0]!,
  )

  await project(page, 'To cancel')
  await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 })
  const ownAsset = await page.evaluate(
    () => Object.keys((window as unknown as { __frameloom: { doc: { assets: object } } }).__frameloom.doc.assets)[0]!,
  )
  await page.getByTestId('open-export').click()
  await page.getByRole('radio', { name: 'Cloud' }).click()
  await page.getByTestId('start-export').click()
  const status = page.getByTestId('cloud-render')
  const id = (await status.getAttribute('data-render-id'))!
  const { url, token } = await runnerFor(page, id)

  const anon = await browser.newContext()
  const media = (asset: string) =>
    anon.request.get(`http://localhost:3000/api/media/${asset}?render=${id}`, {
      headers: { authorization: `Bearer ${token}`, range: 'bytes=0-15' },
    })
  expect((await media(ownAsset)).status()).toBe(206)
  expect((await media(otherAsset)).status()).toBe(404)
  // Wrong token for this job.
  expect(
    (
      await anon.request.get(`http://localhost:3000/api/media/${ownAsset}?render=${id}`, {
        headers: { authorization: 'Bearer not-the-token' },
      })
    ).status(),
  ).toBe(404)

  await page.getByRole('button', { name: 'Cancel render' }).click()
  await expect(status).toHaveAttribute('data-status', 'cancelled')
  expect((await media(ownAsset)).status()).toBe(409)
  await anon.close()

  // A machine that starts after the cancel stops straight away.
  const m = await machine(browser, url)
  await expect(m.page.getByTestId('render-runner-state')).toHaveAttribute('data-status', 'error')
  await expect(m.page.getByTestId('render-runner')).toContainText('Cancelled')
  await m.close()
})
