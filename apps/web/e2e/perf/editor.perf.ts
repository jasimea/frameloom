import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from '../helpers'

/**
 * Browser performance budgets on the production build (PLAN §13):
 *   - editor interactive < 2.5 s
 *   - timeline scroll and clip drag smooth with 200 clips (no long tasks, p95 frame ≤ 34 ms)
 * Numbers are logged so regressions can be spotted before they cross a budget.
 */

const fx = (name: string) => join(import.meta.dirname, '..', 'fixtures', name)
type Controller = {
  doc: { id: string }
  history: { apply: (label: string, recipe: (d: Doc) => void) => void }
  ui: { setState: (s: Record<string, unknown>) => void }
}
type Doc = { tracks: { kind: string; clips: { id: string; start: number; duration: number }[] }[] }
type Win = { __frameloom: Controller; __perf?: { frames: number[]; long: number[]; stop: boolean } }

/** Wait until the page has had a quiet moment, so setup work isn't measured as interaction. */
async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        let quiet = 0
        const check = () =>
          requestIdleCallback(
            (d) => {
              quiet = d.timeRemaining() > 40 ? quiet + 1 : 0
              if (quiet >= 3) done()
              else check()
            },
            { timeout: 2000 },
          )
        check()
      }),
  )
}

/** Record frame intervals and long tasks until stopFrames(). */
async function startFrames(page: Page) {
  await settle(page)
  await page.evaluate(() => {
    const w = window as unknown as Win
    const perf = { frames: [] as number[], long: [] as number[], stop: false }
    w.__perf = perf
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) perf.long.push(e.duration)
    }).observe({ type: 'longtask', buffered: false })
    let last = performance.now()
    const tick = (t: number) => {
      perf.frames.push(t - last)
      last = t
      if (!perf.stop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function stopFrames(page: Page) {
  return page.evaluate(() => {
    const p = (window as unknown as Win).__perf!
    p.stop = true
    const f = [...p.frames.slice(1)].sort((a, b) => a - b)
    const pct = (q: number) => f[Math.min(f.length - 1, Math.floor(q * f.length))] ?? 0
    return { frames: f.length, p50: pct(0.5), p95: pct(0.95), worst: f.at(-1) ?? 0, longTasks: p.long }
  })
}

test('editor is interactive within 2.5 s', async ({ page }) => {
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill('Perf load')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 })
  const url = page.url()

  // Cold-ish open in a fresh tab (same session): navigation start → editor controller + first clip drawn.
  const tab = await page.context().newPage()
  await tab.goto(url)
  await tab.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await expect(tab.getByTestId('clip').first()).toBeVisible()
  const ms = await tab.evaluate(() => performance.now())
  console.log(`editor interactive: ${Math.round(ms)} ms`)
  expect(ms).toBeLessThan(2500)
})

test('timeline stays smooth with 200 clips', async ({ page }) => {
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill('Perf 200')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await expect(page.getByTestId('clip')).toHaveCount(1)

  // PERF_CPU_SLOWDOWN=4 approximates a slow CI runner or a mid-range phone.
  const slowdown = Number(process.env.PERF_CPU_SLOWDOWN ?? 1)
  if (slowdown > 1) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown })
  }
  // Long tasks while the 200 clips first mount (logged, not budgeted: it happens once per open).
  await page.evaluate(() => {
    const w = window as unknown as { __setupLong: number[] }
    w.__setupLong = []
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__setupLong.push(Math.round(e.duration))
    }).observe({ type: 'longtask' })
  })

  // 200 back-to-back copies of the clip on the main track.
  const t0 = Date.now()
  await page.evaluate(() => {
    const c = (window as unknown as Win).__frameloom
    c.history.apply('perf: 200 clips', (d) => {
      const track = d.tracks.find((t) => t.kind === 'video' && t.clips.length)!
      const base = JSON.parse(JSON.stringify(track.clips[0]))
      track.clips = Array.from({ length: 200 }, (_, i) => ({ ...base, id: `clp_perf${i}`, start: i * base.duration }))
    })
    c.ui.setState({ zoom: 40 })
  })
  await expect(page.getByTestId('track-video').first().getByTestId('clip').first()).toBeVisible()
  console.log(`200 clips applied and rendered: ${Date.now() - t0} ms`)
  await settle(page)
  console.log(
    'setup long tasks',
    JSON.stringify(await page.evaluate(() => (window as unknown as { __setupLong: number[] }).__setupLong)),
  )

  // Scroll across the timeline.
  const timeline = page.getByTestId('timeline')
  const box = (await timeline.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await startFrames(page)
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(250, 0)
    await page.waitForTimeout(16)
  }
  const scroll = await stopFrames(page)
  console.log('scroll', JSON.stringify(scroll))

  // Drag a clip back and forth.
  await timeline.evaluate((el) => {
    el.scrollLeft = 0
  })
  const clip = page.getByTestId('track-video').first().getByTestId('clip').nth(3)
  const cb = (await clip.boundingBox())!
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2)
  await startFrames(page)
  await page.mouse.down()
  for (let i = 0; i < 60; i++) {
    await page.mouse.move(cb.x + cb.width / 2 + Math.sin(i / 6) * 120, cb.y + cb.height / 2, { steps: 1 })
    await page.waitForTimeout(16)
  }
  await page.mouse.up()
  const drag = await stopFrames(page)
  console.log('drag', JSON.stringify(drag))

  for (const r of [scroll, drag]) {
    expect(r.longTasks.filter((d) => d > 100)).toEqual([])
    expect(r.p95).toBeLessThanOrEqual(34)
  }
})
