import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { open, signUp } from './helpers'

const fx = (n: string) => join(import.meta.dirname, 'fixtures', n)
test('real LLM edits the timeline (set REAL_LLM=1)', async ({ page }) => {
  test.skip(!process.env.REAL_LLM, 'Calls the configured AI provider; opt in with REAL_LLM=1')
  test.setTimeout(240_000)
  await page.addInitScript(() => localStorage.setItem('frameloom:transcriber', 'mock'))
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByRole('radio', { name: '16:9' }).click()
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as { __frameloom: any }).__frameloom)
  await page.getByTestId('media-input').setInputFiles([fx('clip-a.mp4'), fx('clip-b.mp4')])
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await page.getByRole('button', { name: 'Add clip-b.mp4 to timeline' }).click()
  await page
    .getByLabel('Message the assistant')
    .fill('Make a 5 second vertical 9:16 version of this video and add bold captions.')
  await page.getByTestId('assistant-send').click()
  const last = page.getByTestId('assistant-message').last()
  await expect(last).toBeVisible({ timeout: 120_000 })
  await expect(page.getByLabel('Send')).toBeVisible({ timeout: 180_000 })
  const doc = await page.evaluate(() =>
    JSON.parse(JSON.stringify((window as unknown as { __frameloom: any }).__frameloom.doc)),
  )
  let end = 0
  for (const t of doc.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration)
  await expect(page.getByTestId('assistant-error')).toHaveCount(0)
  expect(doc.canvas).toMatchObject({ width: 1080, height: 1920 })
  expect(end / 1e6).toBeCloseTo(5, 0)
  expect(doc.tracks.some((t: { kind: string }) => t.kind === 'caption')).toBe(true)
})
