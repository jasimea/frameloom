import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

const voiceKey = (() => {
  try {
    return /^ELEVENLABS_API_KEY=\S+/m.test(readFileSync(join(import.meta.dirname, '..', '.dev.vars'), 'utf8'))
  } catch {
    return false
  }
})()
const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)

type Clip = {
  type: string
  name: string
  start: number
  duration: number
  assetId?: string
  fill?: boolean
  muted?: boolean
  volume?: number
  keyframes?: Record<string, unknown[] | undefined>
  words?: { text: string }[]
  text?: string
  transform?: { x: number; y: number }
  style?: { fontSize: number }
}
type Doc = {
  name: string
  canvas: { width: number; height: number }
  assets: Record<string, { name: string; kind: string }>
  tracks: { kind: string; name: string; clips: Clip[] }[]
}
type Win = { __frameloom: { doc: Doc } }
const doc = (page: Page) =>
  page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as Win).__frameloom.doc)) as Doc)
const clipsOf = (d: Doc, kind: string) => d.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips)
const editorReady = (page: Page) => page.waitForFunction(() => !!(window as unknown as Win).__frameloom)

test.describe('AI tools (test model, transcriber, vision and voice)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('frameloom:ai', 'mock')
      localStorage.setItem('frameloom:transcriber', 'mock')
      localStorage.setItem('frameloom:vision', 'mock')
    })
  })

  test('long video to shorts: highlights, review, and vertical shorts with captions and reframe', async ({ page }) => {
    test.setTimeout(180_000)
    await signUp(page)
    await open(page, '/ai/shorts')
    await page.getByTestId('shorts-input').setInputFiles(fx('talk.mp4'))
    await expect(page.getByTestId('shorts-source')).toHaveText('talk.mp4', { timeout: 30_000 })
    await page.getByTestId('find-highlights').click()
    await expect(page.getByTestId('highlight').first()).toBeVisible({ timeout: 60_000 })
    const n = await page.getByTestId('highlight').count()
    expect(n).toBeGreaterThanOrEqual(2)
    // Scores are shown best first.
    const scores = (await page.getByTestId('highlight-score').allTextContents()).map(Number)
    expect([...scores].sort((a, b) => b - a)).toEqual(scores)

    // Edit a title, drop one moment.
    await page.getByLabel('Title for moment 1').fill('The coffee is the easy part')
    await page.getByRole('checkbox', { name: 'Use moment 2' }).uncheck()
    await page.getByTestId('create-shorts').click()
    await expect(page.getByTestId('shorts-created')).toContainText(`${n - 1} shorts created`, { timeout: 90_000 })

    // Activity center remembers both jobs.
    await page.getByTestId('activity-button').filter({ visible: true }).click()
    await expect(page.getByTestId('job-row')).toHaveCount(2)
    await expect(page.getByTestId('job-row').first()).toHaveAttribute('data-status', 'done')
    await page.keyboard.press('Escape')

    await page.getByTestId('shorts-created').getByRole('link', { name: 'The coffee is the easy part' }).click()
    await editorReady(page)
    const d = await doc(page)
    expect(d.canvas).toMatchObject({ width: 1080, height: 1920 })
    const [main] = clipsOf(d, 'video')
    expect(main!.fill).toBe(true)
    expect((main!.keyframes?.x ?? []).length).toBeGreaterThan(1)
    expect(clipsOf(d, 'caption').length).toBeGreaterThan(3)
    expect(clipsOf(d, 'text')[0]!.text).toBe('The coffee is the easy part')

    await open(page, '/projects')
    await expect(page.getByRole('link', { name: /Shorts · talk/ })).toBeVisible()
  })

  test('script to video: storyboard with library matches, voiceover and captions', async ({ page }) => {
    test.setTimeout(180_000)
    await signUp(page)
    await open(page, '/library')
    await page.getByTestId('library-input').setInputFiles([fx('clip-a.mp4'), fx('clip-b.mp4'), fx('still.png')])
    await expect(page.getByTestId('library-card')).toHaveCount(3, { timeout: 30_000 })

    await open(page, '/ai/script')
    await page.getByLabel('What is the video about?').fill('Cold brew for busy commuters')
    await page.getByTestId('write-script').click()
    await expect(page.getByTestId('scene')).toHaveCount(3, { timeout: 30_000 })
    await expect(page.getByLabel('Scene 1 title')).toHaveValue('Wait for it')
    await expect(page.getByRole('combobox', { name: 'Scene 1 graphic' })).toContainText('App grid')
    await expect(page.getByRole('combobox', { name: 'Scene 3 graphic' })).toContainText('No graphic')
    // Footage was matched from the library (names contain "clip" / "still").
    await expect(page.getByRole('button', { name: 'Choose media for scene 1' }).locator('img')).toBeVisible()
    await page.getByLabel('Scene 2 narration').fill('Brewed cold for twenty hours, so it is smooth and never bitter.')
    // Without a voice key the page says plainly that the voice will be a test tone. (Tests always use
    // the test voice; with a real key configured locally the notice is rightly absent.)
    if (!voiceKey) await expect(page.getByTestId('test-voice-notice')).toContainText('test tone, not a real voice')
    // Scene 3 without footage gets a moving background instead of a flat colour.
    await page.getByRole('button', { name: 'remove footage' }).nth(2).click()
    await page.getByTestId('build-video').click()
    await expect(page).toHaveURL(/\/edit\//, { timeout: 90_000 })
    await editorReady(page)
    const d = await doc(page)
    expect(d.name).toBe('All about Cold brew for busy commuters')
    expect(clipsOf(d, 'text').map((c) => c.text)).toEqual(['Wait for it', 'The secret', 'Try it today'])
    const voices = clipsOf(d, 'audio').filter((c) => c.name === 'Voiceover')
    expect(voices).toHaveLength(3)
    expect(d.assets[voices[0]!.assetId!]!.name).toContain('(test tone)')
    // Captions use the voice's own word timings (the test tone's first word starts at 0.15 s).
    const t0 = await page.evaluate(
      (id) =>
        (
          window as unknown as {
            __frameloom: { doc: { transcripts: Record<string, { words: [string, number, number][] }> } }
          }
        ).__frameloom.doc.transcripts[id]!.words[0],
      voices[0]!.assetId!,
    )
    expect(t0[1]).toBe(150_000)
    expect(clipsOf(d, 'video').length).toBeGreaterThanOrEqual(2)
    const captionText = clipsOf(d, 'caption')
      .flatMap((c) => c.words!.map((w) => w.text))
      .join(' ')
    expect(captionText).toContain('twenty hours')

    // Motion graphics from the script: one per scene where the model gave a known template (the
    // mock's third scene names an unknown one, which is dropped), fitted between title and captions.
    const graphics = clipsOf(d, 'overlay').filter(
      (c) => c.type === 'motion' && (c as unknown as { template: string }).template !== 'backdrop',
    ) as unknown as {
      template: string
      start: number
      transform: { y: number; scale: number }
    }[]
    expect(graphics.map((g) => g.template)).toEqual(['app-grid', 'checklist'])
    expect(graphics[0]!.start).toBe(0)
    // Only logos of brands the script names survive, and the model's colour is dropped.
    const params = graphics.map((g) => (g as unknown as { params: Record<string, unknown> }).params)
    expect(params[0]!.apps).toEqual(['notion', 'gmail'])
    expect(params[1]!.accent).toBeUndefined()
    const bg = d.tracks.find((t) => t.name === 'Background')
    expect(bg?.clips.map((c) => (c as unknown as { template: string }).template)).toEqual(['backdrop'])
    expect(d.tracks.findIndex((t) => t.name === 'Background')).toBeLessThan(
      d.tracks.findIndex((t) => t.kind === 'overlay' && t.name !== 'Background'),
    )

    // Switching 9:16 → 16:9 reflows the titles: all stay fully inside the frame.
    await page.getByRole('combobox', { name: 'Aspect ratio' }).click()
    await page.getByRole('option', { name: 'Landscape 16:9' }).click()
    const wide = await doc(page)
    expect(wide.canvas).toEqual(expect.objectContaining({ width: 1920, height: 1080 }))
    for (const c of clipsOf(wide, 'text')) {
      const half = (c.style!.fontSize * 1.25) / 2
      expect(c.transform!.y - half).toBeGreaterThanOrEqual(-540)
      expect(c.transform!.y + half).toBeLessThanOrEqual(540)
    }
  })

  test('translate captions, dub with an AI voice, add B-roll, and write post text', async ({ page }) => {
    test.setTimeout(180_000)
    await signUp(page)
    // A project with captions, plus a library clip for B-roll.
    await open(page, '/library')
    await page.getByTestId('library-input').setInputFiles(fx('clip-b.mp4'))
    await expect(page.getByTestId('library-card')).toHaveCount(1, { timeout: 30_000 })
    await open(page, '/projects?new=true')
    await page.getByLabel('Name').fill('Coffee talk')
    await page.getByRole('button', { name: 'Create project' }).click()
    await editorReady(page)
    await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
    await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
    await page.getByRole('button', { name: 'Captions', exact: true }).click()
    await page.getByTestId('generate-captions').click()
    await expect(page.getByText(/Regenerate/)).toBeVisible({ timeout: 30_000 })

    // B-roll from the library
    await page.getByTestId('add-broll').click()
    await expect(page.getByText(/Added 1 B-roll clip/)).toBeVisible({ timeout: 30_000 })
    let d = await doc(page)
    const broll = d.tracks.find((t) => t.name === 'B-roll')!.clips[0]!
    expect(broll).toMatchObject({ fill: true, muted: true })
    expect(d.assets[broll.assetId!]!.name).toBe('clip-b.mp4')
    await expect(page.getByTestId('save-state')).toHaveText(/Saved/, { timeout: 30_000 })

    // Post text after export
    await page.getByTestId('open-export').click()
    await page.getByRole('radio', { name: '480p' }).click()
    await page.getByTestId('start-export').click()
    await expect(page.getByTestId('export-result')).toBeVisible({ timeout: 90_000 })
    await page.getByTestId('write-post').click()
    await expect(page.getByLabel('Post text')).toHaveValue(
      /You need to see this: Coffee talk[\s\S]*#frameloom #tips #video/,
    )
    await page.keyboard.press('Escape')

    // Translate (captions only) and dub
    await open(page, '/ai/dub')
    await page.getByRole('combobox', { name: 'Project to translate' }).click()
    await page.getByRole('option', { name: 'Coffee talk' }).click()
    await expect(page.getByTestId('dub-lines')).toContainText('caption lines')
    await page.getByTestId('run-translate').click()
    await expect(page.getByTestId('dub-created')).toContainText('1 version ready', { timeout: 60_000 })
    await page.getByTestId('dub-created').getByRole('link', { name: 'Spanish' }).click()
    await editorReady(page)
    d = await doc(page)
    expect(d.name).toBe('Coffee talk (Spanish)')
    expect(clipsOf(d, 'caption').every((c) => c.words![0]!.text === '[sp]')).toBe(true)

    await open(page, '/ai/dub')
    await page.getByRole('combobox', { name: 'Project to translate' }).click()
    await page.getByRole('option', { name: 'Coffee talk', exact: true }).click()
    await page.getByRole('button', { name: 'Spanish' }).click()
    await page.getByRole('button', { name: 'French' }).click()
    await page.getByRole('radio', { name: /Captions \+ AI dub/ }).click()
    await page.getByTestId('run-translate').click()
    await expect(page.getByTestId('dub-created')).toContainText('1 version ready', { timeout: 90_000 })
    await page.getByTestId('dub-created').getByRole('link', { name: 'French' }).click()
    await editorReady(page)
    d = await doc(page)
    const dubClips = d.tracks.filter((t) => t.name.startsWith('Dub fr')).flatMap((t) => t.clips)
    expect(dubClips.length).toBe(clipsOf(d, 'caption').length)
    expect(d.tracks.find((t) => t.name === 'Dub fr')!.clips.length).toBeGreaterThan(0)
    expect(clipsOf(d, 'video').find((c) => c.name === 'clip-a.mp4')?.volume).toBeLessThan(0.2)
  })

  test('the assistant adds B-roll', async ({ page }) => {
    test.setTimeout(120_000)
    await signUp(page)
    await open(page, '/library')
    await page.getByTestId('library-input').setInputFiles(fx('still.png'))
    await expect(page.getByTestId('library-card')).toHaveCount(1, { timeout: 30_000 })
    await open(page, '/projects?new=true')
    await page.getByRole('button', { name: 'Create project' }).click()
    await editorReady(page)
    await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
    await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
    await page.getByRole('button', { name: 'Captions', exact: true }).click()
    await page.getByTestId('generate-captions').click()
    await expect(page.getByText(/Regenerate/)).toBeVisible({ timeout: 30_000 })
    await page.getByLabel('Message the assistant').fill('Add some b-roll from my library')
    await page.getByTestId('assistant-send').click()
    await expect(page.getByTestId('ai-changes').last()).toContainText(/Added 1 B-roll clip from the library/, {
      timeout: 60_000,
    })
    expect((await doc(page)).tracks.find((t) => t.name === 'B-roll')?.clips).toHaveLength(1)
  })
})
