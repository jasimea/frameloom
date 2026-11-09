import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

type Clip = {
  id: string
  type: string
  template?: string
  start: number
  duration: number
  transition?: { kind: string } | null
}
type Win = { __frameloom: { doc: { tracks: { clips: Clip[] }[] }; seek: (us: number) => void } }
const motions = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as Win).__frameloom.doc.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'motion'),
  )
const rail = (page: Page, name: string) => page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name })

test('transitions between graphics: the panel finds the cut and the preview blends them', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByRole('button', { name: 'Create video' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)

  // Two graphics back to back on the Graphics track.
  await rail(page, 'Graphics').click()
  await page.getByRole('button', { name: 'Add Big number graphic' }).click()
  const [first] = await motions(page)
  await page.evaluate((t) => (window as unknown as Win).__frameloom.seek(t), first!.start + first!.duration)
  await rail(page, 'Graphics').click()
  await page.getByRole('button', { name: 'Add Steps graphic' }).click()
  await expect.poll(async () => (await motions(page)).length).toBe(2)
  const [a, b] = (await motions(page)).sort((x, y) => x.start - y.start)
  expect(b!.start).toBe(a!.start + a!.duration)

  // Without a video cut, the panel offers the cut between the graphics.
  await rail(page, 'Transitions').click()
  await expect(page.getByTestId('transitions-panel')).toContainText('Between Big number and Steps')
  await page.getByTestId('transition-slide-left').click()
  await expect.poll(async () => (await motions(page)).find((m) => m.id === b!.id)?.transition?.kind).toBe('slide-left')

  // Across the cut the preview draws both cards moving, with no errors.
  for (const t of [-300_000, 0, 300_000])
    await page.evaluate((x) => (window as unknown as Win).__frameloom.seek(x), b!.start + t)
  await page.waitForTimeout(500)
  const lit = await page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (data[i]! > 200 && data[i + 1]! > 200 && data[i + 2]! > 200) n++
    return n
  })
  expect(lit).toBeGreaterThan(500)

  // A GPU shader transition: its tile shows the real effect, and the preview runs it across the cut.
  const leak = page.getByTestId('transition-light-leak')
  await expect(leak.locator('img')).toHaveAttribute('src', /^blob:/)
  await leak.click()
  await expect.poll(async () => (await motions(page)).find((m) => m.id === b!.id)?.transition?.kind).toBe('light-leak')
  await page.evaluate((x) => (window as unknown as Win).__frameloom.seek(x), b!.start - 100_000)
  await page.waitForTimeout(500)
  const glow = await page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (data[i]! > 120) n++
    return n
  })
  expect(glow).toBeGreaterThan(500)
  expect(errors).toEqual([])
})
