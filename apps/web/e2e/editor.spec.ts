import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny'
import { open, signUp } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)

type Win = { __frameloom: { seek: (us: number) => void; ui: { getState: () => { time: number } } } }

async function newProject(page: Page, name = 'Morning routine') {
  await open(page, '/projects')
  // Under full-suite load the first click can land before hydration; retry until the dialog opens.
  await expect(async () => {
    await page.getByTestId('new-project').click()
    await page.getByTestId('new-blank-video').click({ timeout: 2000 })
    await expect(page.getByLabel('Name')).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 30_000 })
  await page.getByLabel('Name').fill(name)
  await page.getByRole('button', { name: 'Create video' }).click()
  await expect(page).toHaveURL(/\/edit\//)
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
}

async function waitSaved(page: Page) {
  await expect(page.getByTestId('save-state')).toHaveText(/Saved/, { timeout: 30_000 })
}

/** Average brightness of the preview canvas centre (0 = black). */
async function previewLuma(page: Page) {
  return page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext('2d')!
    const { data } = ctx.getImageData(Math.floor(c.width / 2) - 10, Math.floor(c.height / 2) - 10, 20, 20)
    let sum = 0
    for (let i = 0; i < data.length; i += 4) sum += data[i]! + data[i + 1]! + data[i + 2]!
    return sum / (data.length / 4) / 3
  })
}

/** Timeline length in seconds, read from the live document. */
async function timelineSec(page: Page) {
  return page.evaluate(() => {
    const doc = (
      window as unknown as { __frameloom: { doc: { tracks: { clips: { start: number; duration: number }[] }[] } } }
    ).__frameloom.doc
    let end = 0
    for (const t of doc.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration)
    return end / 1e6
  })
}

const clips = (page: Page, kind?: string) =>
  kind ? page.getByTestId(`track-${kind}`).getByTestId('clip') : page.getByTestId('timeline').getByTestId('clip')

test.describe.configure({ mode: 'serial' })

test('editor: import, build a timeline, edit, autosave, reload and export', async ({ page }) => {
  test.setTimeout(180_000)
  await signUp(page)
  await newProject(page)

  // Import two videos and an image.
  await page.getByTestId('media-input').setInputFiles([fx('clip-a.mp4'), fx('clip-b.mp4'), fx('still.png')])
  await expect(page.getByTestId('asset-card')).toHaveCount(3, { timeout: 20_000 })
  await expect(page.getByTestId('save-state')).not.toHaveText(/Uploading/, { timeout: 30_000 })

  // Add both videos to the main track; they append back to back (4s + 3s).
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await page.getByRole('button', { name: 'Add clip-b.mp4 to timeline' }).click()
  await expect(clips(page, 'video')).toHaveCount(2)
  expect(await timelineSec(page)).toBeCloseTo(7, 0)

  // The preview shows real pixels.
  await expect.poll(() => previewLuma(page), { timeout: 10_000 }).toBeGreaterThan(5)

  // Playback advances the playhead.
  await page.getByTestId('play').click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Win).__frameloom.ui.getState().time), { timeout: 10_000 })
    .toBeGreaterThan(600_000)
  await page.getByRole('button', { name: 'Pause' }).click()

  // Split at 2s, then undo / redo.
  await page.keyboard.press('Escape')
  await page.evaluate(() => (window as unknown as Win).__frameloom.seek(2_000_000))
  await page.getByTestId('split').click()
  await expect(clips(page, 'video')).toHaveCount(3)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(clips(page, 'video')).toHaveCount(2)
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(clips(page, 'video')).toHaveCount(3)

  // Select the first piece and ripple-delete it: total becomes 5s.
  await clips(page, 'video').first().click()
  await expect(page.getByTestId('clip-panel')).toBeVisible()
  await page.getByTestId('delete').click()
  await expect(clips(page, 'video')).toHaveCount(2)
  expect(await timelineSec(page)).toBeCloseTo(5, 0)

  // Add a title and edit it.
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await page.getByRole('button', { name: 'Add a heading' }).click()
  await expect(clips(page, 'text')).toHaveCount(1)
  await page.getByLabel('Text', { exact: true }).fill('5 THINGS BEFORE 8AM')
  await page.getByLabel('Text', { exact: true }).blur()
  await expect(clips(page, 'text')).toContainText('5 THINGS BEFORE 8AM')

  // Add music from the Audio panel.
  await page.getByRole('button', { name: 'Audio', exact: true }).click()
  await page.getByTestId('audio-input').setInputFiles(fx('tone.m4a'))
  await page.getByRole('button', { name: 'Add tone.m4a to timeline' }).click()
  await expect(clips(page, 'audio')).toHaveCount(1)

  // Autosave, then reload: everything comes back.
  await expect(page.getByTestId('save-state')).not.toHaveText(/Uploading/, { timeout: 30_000 })
  await waitSaved(page)
  await page.reload()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await expect(clips(page, 'video')).toHaveCount(2)
  await expect(clips(page, 'text')).toHaveCount(1)
  await expect(clips(page, 'audio')).toHaveCount(1)
  await expect.poll(() => previewLuma(page), { timeout: 15_000 }).toBeGreaterThan(5)

  // Export 480p MP4 and inspect the file.
  const expected = await timelineSec(page)
  await page.getByTestId('open-export').click()
  await page.getByRole('radio', { name: '480p' }).click()
  const download = page.waitForEvent('download', { timeout: 120_000 })
  await page.getByTestId('start-export').click()
  const file = await download
  const path = await file.path()
  const bytes = readFileSync(path)
  expect(bytes.length).toBeGreaterThan(20_000)
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes) })
  const duration = await input.computeDuration()
  expect(Math.abs(duration - expected)).toBeLessThan(0.15)
  const v = await input.getPrimaryVideoTrack()
  const a = await input.getPrimaryAudioTrack()
  expect(v?.displayWidth).toBe(480)
  expect(v?.displayHeight).toBe(854)
  // AAC, so the file plays on iPhones and QuickTime (a WASM encoder fills in where the browser has none).
  expect(a?.codec).toBe('aac')
  await expect(page.getByTestId('export-result')).toContainText('.mp4')
})

test('projects: list, rename, duplicate and delete', async ({ page }) => {
  await signUp(page)
  await newProject(page, 'Cold brew launch')
  await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await expect(page.getByTestId('save-state')).not.toHaveText(/Uploading/, { timeout: 30_000 })
  await waitSaved(page)

  await open(page, '/projects')
  const card = page.getByTestId('project-card').filter({ hasText: 'Cold brew launch' })
  await expect(card).toBeVisible()
  await expect(card.locator('img')).toBeVisible()

  await card.getByRole('button', { name: /More actions/ }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.getByLabel('Video name').fill('Cold brew v2')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId('project-card').filter({ hasText: 'Cold brew v2' })).toBeVisible()

  await page
    .getByTestId('project-card')
    .filter({ hasText: 'Cold brew v2' })
    .getByRole('button', { name: /More actions/ })
    .click()
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(2)

  await page
    .getByTestId('project-card')
    .filter({ hasText: '(copy)' })
    .getByRole('button', { name: /More actions/ })
    .click()
  // Deleting moves to the trash (restorable), so there's no confirmation step.
  await page.getByRole('menuitem', { name: 'Move to trash' }).click()
  await expect(page.getByText('Moved 1 video to the trash')).toBeVisible()
  await expect(page.getByTestId('project-card')).toHaveCount(1)

  // Home shows it under Recent videos.
  await open(page, '/')
  await expect(page.getByTestId('project-card').filter({ hasText: 'Cold brew v2' })).toBeVisible()
})

test('security: other users cannot open a project or its media; media supports range requests', async ({ browser }) => {
  const a = await browser.newPage()
  await signUp(a)
  await newProject(a, 'Private project')
  await a.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await expect(a.getByTestId('asset-card')).toHaveCount(1)
  await expect(a.getByTestId('save-state')).not.toHaveText(/Uploading/, { timeout: 30_000 })
  const projectUrl = a.url()
  const assetId = await a.evaluate(
    () => Object.keys((window as unknown as { __frameloom: { doc: { assets: object } } }).__frameloom.doc.assets)[0],
  )

  // Owner can stream with Range.
  const ranged = await a.request.get(`/api/media/${assetId}`, { headers: { range: 'bytes=0-99' } })
  expect(ranged.status()).toBe(206)
  expect((await ranged.body()).length).toBe(100)

  // Signed-out request is rejected.
  const anon = await browser.newContext()
  expect((await anon.request.get(`http://localhost:3000/api/media/${assetId}`)).status()).toBe(401)

  // Another user gets nothing.
  const bCtx = await browser.newContext()
  const b = await bCtx.newPage()
  await signUp(b)
  expect((await b.request.get(`/api/media/${assetId}`)).status()).toBe(404)
  await b.goto(projectUrl)
  await expect(b.getByText("We couldn't open this video")).toBeVisible()
})
