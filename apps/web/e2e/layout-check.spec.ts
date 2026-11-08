import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

type Clip = { id: string; type: string; transform: { x: number; y: number } }
type Doc = { canvas: { width: number; height: number }; tracks: { clips: Clip[] }[] }
type Win = { __frameloom: { doc: Doc; edit: (label: string, fn: (d: Doc) => void) => void } }

const motion = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as Win).__frameloom.doc.tracks.flatMap((t) => t.clips).find((c) => c.type === 'motion'),
  )

test('export: the layout check finds a graphic off the frame, fixes it, and asks the vision model', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => localStorage.setItem('frameloom:ai', 'mock'))
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill('Layout check')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)

  await page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Graphics' }).click()
  await page.getByRole('button', { name: 'Add Checklist graphic' }).click()
  await expect.poll(() => motion(page)).toBeTruthy()

  // Placed by the app: nothing to report.
  await page.getByTestId('open-export').click()
  await expect(page.getByTestId('layout-clear')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('export-dialog')).toBeHidden()

  // Pushed half off the right edge.
  await page.evaluate(() => {
    const ed = (window as unknown as Win).__frameloom
    ed.edit('Move', (d) => {
      const c = d.tracks.flatMap((t) => t.clips).find((x) => x.type === 'motion')!
      c.transform.x = d.canvas.width / 2
    })
  })
  await page.getByTestId('open-export').click()
  await expect(page.getByTestId('layout-check')).toBeVisible()
  const issues = page.getByTestId('layout-issues')
  await expect(issues).toContainText(/checklist graphic is cut off at the right edge \(\d+% hidden\)/)

  // Fix puts it back inside the frame (one undo step).
  await issues.getByRole('button', { name: 'Fix' }).click()
  await expect(page.getByTestId('layout-clear')).toBeVisible()
  const fixed = await motion(page)
  expect(Math.abs(fixed!.transform.x)).toBeLessThan(200)

  // The vision model (keyless test model here) looks at the key frames.
  await page.getByTestId('check-frames').click()
  await expect(page.getByTestId('frame-check')).toContainText(/Vision model found nothing in \d+ frames/)
})
