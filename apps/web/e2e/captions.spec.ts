import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)

type Doc = {
  tracks: { kind: string; clips: { start: number; duration: number; type: string }[] }[]
  captionStyle: { preset: string }
}
type Win = { __frameloom: { doc: Doc; seek: (us: number) => void } }

const doc = (page: Page) =>
  page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as Win).__frameloom.doc)) as Doc)
const lengthSec = async (page: Page) => {
  const d = await doc(page)
  let end = 0
  for (const t of d.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration)
  return end / 1e6
}

async function projectWith(page: Page, files: string[], panel: 'media' | 'audio' = 'media') {
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  if (panel === 'audio') await page.getByRole('button', { name: 'Audio', exact: true }).click()
  await page.getByTestId(panel === 'audio' ? 'audio-input' : 'media-input').setInputFiles(files.map(fx))
  for (const f of files) await page.getByRole('button', { name: `Add ${f} to timeline` }).click()
}

test.describe('captions (mock transcriber)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('frameloom:transcriber', 'mock'))
  })

  test('generate, restyle, edit and undo captions', async ({ page }) => {
    await projectWith(page, ['clip-a.mp4'])
    await page.getByRole('button', { name: 'Captions', exact: true }).click()
    await page.getByTestId('generate-captions').click()
    await expect(page.getByTestId('caption-count')).toContainText('words', { timeout: 30_000 })
    const captions = page.getByTestId('track-caption').getByTestId('clip')
    await expect(captions.first()).toBeVisible()
    const n = await captions.count()
    expect(n).toBeGreaterThan(2)

    // Style preset and words per line.
    await page.getByRole('radio', { name: 'Karaoke' }).click()
    expect((await doc(page)).captionStyle.preset).toBe('karaoke')
    await page.getByLabel('Words per line').fill('6')
    await expect.poll(() => captions.count()).toBeLessThan(n)

    // Edit one caption's text.
    await captions.first().click()
    await page.getByLabel('Caption text').fill('Hello from Frameloom')
    await page.getByLabel('Caption text').blur()
    await expect(captions.first()).toContainText('Hello from Frameloom')

    // Undo back to no captions.
    for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByTestId('track-caption')).toHaveCount(0)
  })

  test('fix misheard words with the script that was read', async ({ page }) => {
    await projectWith(page, ['clip-a.mp4'])
    await page.getByRole('button', { name: 'Captions', exact: true }).click()
    await page.getByTestId('generate-captions').click()
    await expect(page.getByTestId('caption-count')).toContainText('words', { timeout: 30_000 })
    // The (mock) recogniser heard "Um, so the coffee…"; the script has no "Um" and a name it misheard.
    await page
      .getByLabel('Your script')
      .fill('So the coffee is the easy part. Honestly, the Frameloom whiteboard changed everything for us.')
    await page.getByTestId('apply-script').click()
    const text = (await page.getByTestId('track-caption').getByTestId('clip').allTextContents()).join(' ')
    expect(text).toContain('Honestly,')
    expect(text).toContain('Frameloom')
    expect(text).not.toContain('Um,')
  })

  test('edit by transcript: remove fillers and cut selected words', async ({ page }) => {
    await projectWith(page, ['clip-a.mp4'])
    await page.getByRole('tab', { name: 'transcript' }).click()
    await page.getByTestId('transcribe').click()
    const words = page.getByTestId('word')
    await expect(words).toHaveCount(15, { timeout: 30_000 })
    const before = await lengthSec(page)

    await page.getByTestId('remove-fillers').click()
    await expect(words).toHaveCount(14)
    await expect(words.first()).toHaveText('so')
    expect(await lengthSec(page)).toBeLessThan(before)

    // Select "the coffee is" with click + shift-click, then Delete.
    await words.nth(1).click()
    await words.nth(3).click({ modifiers: ['Shift'] })
    await expect(page.getByTestId('delete-words')).toContainText('Cut 3 words')
    await page.keyboard.press('Delete')
    await expect(words).toHaveCount(11)
    await expect(words.nth(1)).toHaveText('the')
    await expect(words.nth(2)).toHaveText('easy')

    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(words).toHaveCount(14)
  })
})

test('remove silences from audio levels (no transcript)', async ({ page }) => {
  await projectWith(page, ['speech.m4a'], 'audio')
  const before = await lengthSec(page)
  await page.getByTestId('remove-silences').click()
  await expect(page.getByText(/Removed \d+ silences/)).toBeVisible({ timeout: 20_000 })
  const after = await lengthSec(page)
  expect(before - after).toBeGreaterThan(0.8)
})

test('real on-device Whisper transcription', async ({ page }) => {
  test.skip(!!process.env.CI, 'Downloads a speech model; run locally')
  test.setTimeout(300_000)
  // On this device on purpose (never the paid cloud service in tests).
  await page.addInitScript(() => localStorage.setItem('frameloom:transcription', 'device'))
  await projectWith(page, ['speech.m4a'], 'audio')
  await page.getByRole('button', { name: 'Captions', exact: true }).click()
  await page.getByLabel('Speech model').click()
  await page.getByRole('option', { name: /Fast/ }).click()
  await page.getByLabel('Spoken language').click()
  await page.getByRole('option', { name: 'English' }).click()
  await page.getByTestId('generate-captions').click()
  await expect(page.getByTestId('caption-count')).toContainText('words', { timeout: 240_000 })
  const text = (await page.getByTestId('track-caption').getByTestId('clip').allTextContents()).join(' ').toLowerCase()
  expect(text).toContain('coffee')
  expect(text).toMatch(/whiteboard|white board/)

  // The 1.5 s pause shows up in the transcript and can be shortened.
  await page.getByRole('tab', { name: 'transcript' }).click()
  const before = await lengthSec(page)
  await page.getByTestId('shorten-pauses').click()
  expect(await lengthSec(page)).toBeLessThan(before - 0.8)
})
