import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)
type Doc = {
  canvas: { width: number; height: number }
  tracks: { kind: string; clips: { start: number; duration: number }[] }[]
}
type Win = { __frameloom: { doc: Doc } }

const doc = (page: Page) =>
  page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as Win).__frameloom.doc)) as Doc)
const lengthSec = async (page: Page) => {
  const d = await doc(page)
  let end = 0
  for (const t of d.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration)
  return end / 1e6
}

async function editorWithClips(page: Page, aspect: '9:16' | '16:9' = '16:9') {
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByRole('radio', { name: aspect }).click()
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await page.getByTestId('media-input').setInputFiles([fx('clip-a.mp4'), fx('clip-b.mp4')])
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await page.getByRole('button', { name: 'Add clip-b.mp4 to timeline' }).click()
  await expect(page.getByTestId('track-video').getByTestId('clip')).toHaveCount(2)
}

async function ask(page: Page, text: string) {
  await page.getByLabel('Message the assistant').fill(text)
  await page.getByTestId('assistant-send').click()
}

test.describe('assistant (mock model)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('frameloom:ai', 'mock')
      localStorage.setItem('frameloom:transcriber', 'mock')
    })
  })

  test('a multi-step request edits the timeline and Undo all reverts it', async ({ page }) => {
    test.setTimeout(120_000)
    await editorWithClips(page)
    const before = await lengthSec(page)
    expect(before).toBeGreaterThan(6.9)

    await ask(page, 'Make a 5 second vertical version with bold captions')
    const card = page.getByTestId('ai-changes')
    await expect(card).toContainText(/3 changes applied/, { timeout: 60_000 })
    await expect(card).toContainText('Trimmed to 5s')
    await expect(card).toContainText('Changed the canvas to 9:16')
    await expect(card).toContainText(/Added \d+ captions in bold-pop/)
    await expect(page.getByTestId('assistant-message').last()).toContainText('Done. I made 3 changes')

    const d = await doc(page)
    expect(d.canvas).toMatchObject({ width: 1080, height: 1920 })
    expect(await lengthSec(page)).toBeCloseTo(5, 1)
    expect(d.tracks.some((t) => t.kind === 'caption' && t.clips.length > 0)).toBe(true)
    // Each AI edit is its own undo step, labelled for the user.
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()

    await page.getByTestId('ai-undo-all').click()
    await expect.poll(() => lengthSec(page)).toBeGreaterThan(6.9)
    const after = await doc(page)
    expect(after.canvas).toMatchObject({ width: 1920, height: 1080 })
    expect(after.tracks.some((t) => t.kind === 'caption')).toBe(false)
  })

  test('chat is kept per project and the panel collapses', async ({ page }) => {
    test.setTimeout(120_000)
    await editorWithClips(page)
    await ask(page, 'Cut the silences')
    await expect(page.getByTestId('assistant-message').last()).toContainText(/Done|No long silences/, {
      timeout: 60_000,
    })
    await page.getByRole('button', { name: 'Collapse assistant' }).click()
    await expect(page.getByTestId('assistant')).toHaveCount(0)
    await page.getByTestId('assistant-open').click()
    await expect(page.getByTestId('user-message')).toHaveText('Cut the silences')
    await page.reload()
    await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
    await expect(page.getByTestId('user-message')).toHaveText('Cut the silences')
  })

  test('motion graphics: the assistant adds one with real details, then edits it', async ({ page }) => {
    test.setTimeout(120_000)
    await editorWithClips(page)
    await ask(page, 'Add a chat animation of the customer asking if it is ready')
    const card = page.getByTestId('ai-changes')
    await expect(card).toContainText('Added a chat conversation graphic at 0s', { timeout: 60_000 })
    type M = { type: string; id: string; template?: string; params?: Record<string, unknown> }
    const motions = async () =>
      (await doc(page)).tracks.flatMap((t) => t.clips as unknown as M[]).filter((c) => c.type === 'motion')
    expect(await motions()).toEqual([
      expect.objectContaining({ template: 'chat', params: expect.objectContaining({ app: 'telegram' }) }),
    ])
    // The assistant sees it in the timeline and can change its content.
    await ask(page, 'Rename the contact to Support')
    await expect(page.getByTestId('ai-changes').last()).toContainText('Updated the chat conversation', {
      timeout: 60_000,
    })
    expect((await motions())[0]!.params!.contact).toBe('Support')
  })
})

const providerConfigured = (() => {
  try {
    return /^(AI_BASE_URL|OPENROUTER_API_KEY)=\S+/m.test(
      readFileSync(join(import.meta.dirname, '../.dev.vars'), 'utf8'),
    )
  } catch {
    return false
  }
})()

test('assistant explains when no AI key is configured', async ({ page }) => {
  test.skip(providerConfigured, 'An AI provider is configured in .dev.vars')
  await editorWithClips(page)
  await ask(page, 'Add captions')
  await expect(page.getByTestId('assistant-error')).toContainText(/not configured|OPENROUTER_API_KEY/i, {
    timeout: 30_000,
  })
})

test('usage is metered and the spending limit blocks the assistant', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    localStorage.setItem('frameloom:ai', 'mock')
    localStorage.setItem('frameloom:transcriber', 'mock')
  })
  await editorWithClips(page)
  await ask(page, 'Make it 9:16')
  await expect(page.getByTestId('assistant-message').last()).toContainText('Done', { timeout: 60_000 })

  await open(page, '/settings/ai')
  const card = page.getByTestId('ai-settings')
  await expect(card).toContainText(/[1-9]\d* requests/)
  await page.getByLabel('Monthly spending limit (USD)').fill('0')
  await page.getByRole('button', { name: 'Save AI settings' }).click()
  await expect(page.getByText('AI settings saved')).toBeVisible()

  await page.goBack()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await ask(page, 'Make it 16:9')
  await expect(page.getByTestId('assistant-error')).toContainText('spending limit', { timeout: 30_000 })
})
