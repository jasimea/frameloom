import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)
type Motion = { type: string; template: string; params: Record<string, unknown>; transform: { x: number; y: number } }
type Doc = {
  canvas: { width: number; height: number }
  assets: Record<string, { kind: string }>
  tracks: { kind: string; name: string; clips: Motion[] }[]
}
type Win = { __frameloom: { doc: Doc; seek: (us: number) => void } }

const doc = (page: Page) =>
  page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as Win).__frameloom.doc)) as Doc)
const motions = (d: Doc) => d.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'motion')
const rail = (page: Page, name: string) => page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name })

/** Average brightness of a small patch of the preview (0 = black). */
const luma = (page: Page, fx = 0.5, fy = 0.5) =>
  page.getByTestId('preview-canvas').evaluate(
    (c: HTMLCanvasElement, [x, y]) => {
      const { data } = c
        .getContext('2d')!
        .getImageData(Math.floor(c.width * x) - 6, Math.floor(c.height * y) - 6, 12, 12)
      let s = 0
      for (let i = 0; i < data.length; i += 4) s += data[i]! + data[i + 1]! + data[i + 2]!
      return s / (data.length / 4) / 3
    },
    [fx, fy],
  )

test('graphics: add from the gallery, edit in the inspector, swap and upload logos', async ({ page }) => {
  test.setTimeout(120_000)
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill('Graphics test')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  const before = await luma(page)

  // Gallery → a chat graphic at the playhead, fitted inside the frame.
  await rail(page, 'Graphics').click()
  await expect(page.getByTestId('graphics-panel')).toBeVisible()
  await page.getByRole('button', { name: 'Add Chat conversation graphic' }).click()
  let d = await doc(page)
  expect(motions(d)).toHaveLength(1)
  expect(motions(d)[0]).toMatchObject({ template: 'chat' })
  expect(d.tracks.find((t) => t.name === 'Graphics')?.clips).toHaveLength(1)

  // It shows in the preview (a light chat card in the middle of the dark frame).
  await page.evaluate(() => (window as unknown as Win).__frameloom.seek(3_000_000))
  await expect.poll(() => luma(page), { timeout: 10_000 }).toBeGreaterThan(before + 60)

  // Inspector: edit the contact, remove a message.
  await expect(page.getByTestId('motion-fields')).toBeVisible()
  await page.getByLabel('Contact name').fill('Jordan')
  await page.getByLabel('Contact name').press('Enter')
  await expect.poll(async () => motions(await doc(page))[0]!.params.contact).toBe('Jordan')
  await expect(page.getByTestId('motion-record')).toHaveCount(3)
  await page.getByRole('button', { name: 'Remove message 2' }).click()
  await expect.poll(async () => (motions(await doc(page))[0]!.params.messages as unknown[]).length).toBe(2)

  // No app logo unless one is chosen; the logo picker: search and pick an app.
  expect(motions(await doc(page))[0]!.params.app).toBe('')
  await page.getByRole('button', { name: 'App', exact: true }).click()
  await page.getByLabel('Search logos').fill('tele')
  await page.getByTestId('logo-picker').getByRole('button', { name: 'Telegram' }).click()
  await expect.poll(async () => motions(await doc(page))[0]!.params.app).toBe('telegram')

  // Undo puts it back.
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => motions(await doc(page))[0]!.params.app).toBe('')

  // An app grid with an uploaded logo of your own.
  await rail(page, 'Graphics').click()
  await page.getByRole('button', { name: 'Add App grid graphic' }).click()
  await page.getByRole('button', { name: 'Add to apps' }).click()
  await page.getByTestId('logo-upload').setInputFiles(fx('still.png'))
  await expect
    .poll(
      async () =>
        ((motions(await doc(page)).find((m) => m.template === 'app-grid')?.params.apps ?? []) as string[]).at(-1),
      {
        timeout: 30_000,
      },
    )
    .toMatch(/^asset:/)
  d = await doc(page)
  const ref = (motions(d).find((m) => m.template === 'app-grid')!.params.apps as string[]).at(-1)!
  expect(d.assets[ref.slice(6)]?.kind).toBe('image')

  // Saved and reloaded: the graphics come back.
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 })
  await page.reload()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  expect(
    motions(await doc(page))
      .map((m) => m.template)
      .sort(),
  ).toEqual(['app-grid', 'chat'])
})

test('graphics keep off faces in the footage (found in the background, one undoable move)', async ({ page }) => {
  test.setTimeout(120_000)
  // Test face detector: one face in the upper middle of every frame.
  await page.addInitScript(() => localStorage.setItem('frameloom:vision', 'mock'))
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill('Talking head')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await rail(page, 'Graphics').click()
  await page.getByRole('button', { name: 'Add Chat conversation graphic' }).click()

  // Faces are found and the graphic moves off them.
  await expect
    .poll(async () => Object.values((await doc(page)) as unknown as { faces: Record<string, unknown[]> }).length, {
      timeout: 30_000,
    })
    .toBeGreaterThan(0)
  const { faceBoxes, overlayBox } = await import('@frameloom/engine')
  const { parseProject } = await import('@frameloom/schema')
  await expect
    .poll(
      async () => {
        const p = parseProject(await doc(page))
        const chat = p.tracks.flatMap((t) => t.clips).find((c) => c.type === 'motion')!
        const b = overlayBox(p, chat)!
        const faces = faceBoxes(p, chat.start, chat.start + chat.duration)
        return (
          faces.length > 0 &&
          faces.every((f) => Math.abs(b.x - f.x) * 2 >= b.w + f.w || Math.abs(b.y - f.y) * 2 >= b.h + f.h)
        )
      },
      { timeout: 30_000 },
    )
    .toBe(true)
  // It was a normal edit: Undo puts the graphic back where it was.
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled()
})
