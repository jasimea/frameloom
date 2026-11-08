import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)
type Motion = { type: string; template: string; start: number; params: Record<string, unknown> }
type Win = { __frameloom: { doc: { tracks: { clips: Motion[] }[] } } }
const motions = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as Win).__frameloom.doc.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'motion'),
  )

test('graphics panel: match graphics to speech replaces unrelated graphics in one undo step', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    localStorage.setItem('frameloom:transcriber', 'mock')
    localStorage.setItem('frameloom:ai', 'mock')
  })
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await page.getByTestId('media-input').setInputFiles([fx('clip-a.mp4')])
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()

  // Without speech there is nothing to follow.
  const rail = (name: string) => page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name })
  await rail('Graphics').click()
  await expect(page.getByTestId('match-speech-empty')).toBeVisible()

  // Captions give the speech; an unrelated calendar sits over it.
  await page.getByRole('button', { name: 'Captions', exact: true }).click()
  await page.getByTestId('generate-captions').click()
  await expect(page.getByTestId('caption-count')).toContainText('words', { timeout: 30_000 })
  await rail('Graphics').click()
  await page.getByRole('button', { name: 'Add Calendar booking graphic' }).click()
  await expect.poll(async () => (await motions(page)).map((m) => m.template)).toEqual(['calendar'])

  await rail('Graphics').click()
  await page.getByTestId('match-speech-run').click()
  const plan = page.getByTestId('match-speech-plan')
  await expect(plan).toContainText('Checklist')
  // The (test) model also proposed an overlapping calendar, an unnamed logo grid and an unknown
  // template: all dropped. Its colour is ignored, and the old calendar is gone.
  const after = await motions(page)
  expect(after.map((m) => m.template)).toEqual(['checklist'])
  expect(after[0]!.params.accent).not.toBe('#ff0000')
  expect((after[0]!.params.items as string[]).length).toBeGreaterThan(0)

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => (await motions(page)).map((m) => m.template)).toEqual(['calendar'])
})
