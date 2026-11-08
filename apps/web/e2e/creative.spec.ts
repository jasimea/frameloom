import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny'
import { open, signUp } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)
const ENGINE = join(import.meta.dirname, '..', '..', '..', 'packages', 'engine', 'src')

type AnyClip = {
  id: string
  type: string
  start: number
  duration: number
  name: string
  filter?: { id: string } | null
  effects?: { kind: string }[]
  transition?: { kind: string; duration: number } | null
  keyframes: Record<string, { t: number; v: number }[] | undefined>
  animation: { in: { kind: string } | null }
  fill?: boolean
  background?: { mode: string } | null
  volumeEnvelope?: { t: number; v: number }[]
  sticker?: string
  assetId?: string
}
type Doc = {
  tracks: { kind: string; name: string; clips: AnyClip[] }[]
  beats: Record<string, number[]>
  assets: Record<string, { name: string }>
}
type Ed = {
  doc: Doc
  seek: (us: number) => void
  select: (ids: string[], open?: boolean) => void
  ui: { getState: () => { time: number } }
}
type Win = { __frameloom: Ed }

const doc = (page: Page) =>
  page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as Win).__frameloom.doc)) as Doc)
const main = (d: Doc) => d.tracks.find((t) => t.kind === 'video')!.clips

async function seek(page: Page, us: number) {
  await page.evaluate((t) => (window as unknown as Win).__frameloom.seek(t), us)
}

async function editor(page: Page) {
  await signUp(page)
  await open(page, '/projects?new=true')
  await page.getByRole('radio', { name: '9:16' }).click()
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await page.getByTestId('media-input').setInputFiles([fx('clip-a.mp4'), fx('clip-b.mp4')])
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await page.getByRole('button', { name: 'Add clip-b.mp4 to timeline' }).click()
  await expect(page.getByTestId('track-video').getByTestId('clip')).toHaveCount(2)
}

const rail = (page: Page, name: string) => page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name })

test.describe('creative tools', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('frameloom:vision', 'mock')
      localStorage.setItem('frameloom:ai', 'mock')
      localStorage.setItem('frameloom:transcriber', 'mock')
    })
  })

  test('filters, effects, transitions, stickers, animation and keyframes; export matches the preview', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    await editor(page)

    // Filter + effects on the first clip: select it, then pick looks.
    await seek(page, 1_000_000)
    await page.getByTestId('track-video').getByTestId('clip').first().click()
    await rail(page, 'Filters').click()
    await expect(page.getByTestId('filters-panel')).toContainText('clip-a.mp4')
    await page.getByTestId('filter-vintage').click()
    await expect(page.getByTestId('filter-vintage')).toHaveAttribute('aria-pressed', 'true')
    await rail(page, 'Effects').click()
    await page.getByTestId('effect-vignette').click()
    await page.getByTestId('effect-rgb-split').click()
    await expect(page.getByTestId('applied-effect')).toHaveCount(2)
    let d = await doc(page)
    expect(main(d)[0]!.filter?.id).toBe('vintage')
    expect(main(d)[0]!.effects?.map((e) => e.kind)).toEqual(['vignette', 'rgb-split'])
    expect(main(d)[1]!.filter ?? null).toBeNull()

    // Transition at the cut, from the timeline handle.
    await page.getByTestId('cut-handle').click()
    await expect(page.getByTestId('transitions-panel')).toBeVisible()
    await page.getByTestId('transition-dissolve').click()
    d = await doc(page)
    expect(main(d)[1]!.transition).toEqual({ kind: 'dissolve', duration: 500_000 })
    await expect(page.getByRole('button', { name: 'Edit dissolve transition' })).toBeVisible()

    // Sticker with a pop-in, on its own track.
    await seek(page, 500_000)
    await rail(page, 'Stickers').click()
    await page.getByRole('button', { name: 'Add 🔥 sticker' }).click()
    d = await doc(page)
    const stickers = d.tracks.find((t) => t.name === 'Stickers')!
    expect(stickers.clips[0]).toMatchObject({ type: 'sticker', sticker: 'emoji:🔥', start: 500_000 })
    expect(stickers.clips[0]!.animation.in?.kind).toBe('pop')

    // Text with a typewriter entrance and a keyframed zoom.
    await rail(page, 'Text').click()
    await page.getByRole('button', { name: 'Add a heading' }).click()
    await expect(page.getByTestId('clip-panel')).toBeVisible()
    await page.getByRole('combobox', { name: 'In animation' }).click()
    await page.getByRole('option', { name: 'Typewriter' }).click()
    await seek(page, 600_000)
    await page.getByTestId('key-scale').click()
    await expect(page.getByTestId('key-scale')).toHaveAttribute('aria-pressed', 'true')
    await seek(page, 2_000_000)
    await page.getByTestId('key-scale').click()
    d = await doc(page)
    const title = d.tracks.find((t) => t.kind === 'text')!.clips[0]!
    expect(title.animation.in?.kind).toBe('typewriter')
    expect(title.keyframes.scale?.map((k) => k.t)).toEqual([100_000, 1_500_000])
    await expect(page.getByTestId('keyframe-mark')).toHaveCount(2)

    // Golden frames: export 480p MP4, decode frames in the page and compare them with the
    // preview renderer at the same times (inside the transition and mid-clip with effects).
    await page.getByTestId('open-export').click()
    await page.getByRole('radio', { name: '480p' }).click()
    const download = page.waitForEvent('download', { timeout: 120_000 })
    await page.getByTestId('start-export').click()
    const file = await download
    const bytes = readFileSync(await file.path())
    const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes) })
    expect((await input.getPrimaryVideoTrack())?.displayHeight).toBe(854)
    await expect(page.getByTestId('export-result')).toBeVisible()

    const cut = main(d)[1]!.start
    // Compare on the export's frame grid (30 fps).
    const onFrame = (us: number) => Math.round((Math.round((us * 30) / 1e6) * 1e6) / 30)
    const diffs = await page.evaluate(
      async ({ engine, times }) => {
        const eng = await import(/* @vite-ignore */ `/@fs${engine}/index.ts`)
        const br = await import(/* @vite-ignore */ `/@fs${engine}/browser/index.ts`)
        const ed = (
          window as unknown as { __frameloom: { doc: unknown; resolve: (id: string) => Promise<Blob | string> } }
        ).__frameloom
        const href = (document.querySelector('a[download$=".mp4"]') as HTMLAnchorElement).href
        const blob = await (await fetch(href)).blob()
        // Decode the exported file with the same frame reader the editor uses.
        const exported = new br.FrameStore(async () => blob, { maxSize: 854 })
        const asset = {
          id: 'export',
          kind: 'video',
          hasVideo: true,
          hasAudio: true,
          duration: 1e9,
          width: 480,
          height: 854,
        }
        const store = new br.FrameStore(ed.resolve, { maxSize: 854 })
        const out: number[] = []
        for (const t of times) {
          const got = await exported.get(asset, t + 1000)
          const ref = new OffscreenCanvas(480, 854)
          eng.renderFrame(ref.getContext('2d'), ed.doc, t, await br.decodeFrames(ed.doc, t, store), {
            width: 480,
            height: 854,
          })
          const small = new OffscreenCanvas(90, 160)
          const sc = small.getContext('2d')!
          sc.drawImage(ref, 0, 0, 90, 160)
          const a = sc.getImageData(0, 0, 90, 160).data
          const bc = new OffscreenCanvas(90, 160).getContext('2d')!
          bc.drawImage(got.image, 0, 0, 90, 160)
          const b = bc.getImageData(0, 0, 90, 160).data
          let sum = 0
          for (let i = 0; i < a.length; i += 4)
            sum += Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!)
          out.push(sum / (a.length / 4) / 3)
        }
        store.dispose()
        exported.dispose()
        return out
      },
      { engine: ENGINE, times: [1_000_000, cut - 100_000, cut + 100_000, cut + 1_500_000].map(onFrame) },
    )
    // The first frame is mid-animation (sticker pop-in, typewriter title), where H.264 and the
    // frame grid add a little more difference (measured 5.7–6.2 depending on where the overlays sit).
    // A real mismatch (missing layer, wrong time) is far above these.
    for (const [i, diff] of diffs.entries()) expect(diff).toBeLessThan(i === 0 ? 7.5 : 6)
  })

  test('beat sync, ducking, smart reframe, background removal, GIF and subtitles', async ({ page }) => {
    test.setTimeout(240_000)
    await editor(page)
    // Music on its own track from 0.
    await rail(page, 'Audio').click()
    await page.getByTestId('audio-input').setInputFiles([fx('beat.wav')])
    await seek(page, 0)
    await page.getByRole('button', { name: 'Add beat.wav to timeline' }).click()

    await page.getByTestId('beat-sync').click()
    await expect(page.getByText(/Synced \d cuts? to the beat/)).toBeVisible({ timeout: 30_000 })
    const d = await doc(page)
    const wav = Object.entries(d.assets).find(([, a]) => a.name === 'beat.wav')![0]
    const beats = d.beats[wav]!
    expect(beats.slice(0, 3)).toEqual([250_000, 750_000, 1_250_000])
    for (const c of main(d)) expect(beats).toContain(c.start + c.duration)
    await expect(page.getByTestId('beat-mark').first()).toBeAttached()

    // Ducking needs speech: the video clips have audio, so voice comes from their levels.
    await page.getByTestId('duck-music').click()
    await expect(page.getByText(/Music lowered under/)).toBeVisible({ timeout: 30_000 })
    const music = (await doc(page)).tracks.find((t) => t.kind === 'audio')!.clips.find((c) => c.assetId === wav)!
    expect(music.volumeEnvelope!.some((p) => p.v < 0.5)).toBe(true)

    // Smart reframe + background removal (mock vision model).
    await page.getByTestId('track-video').getByTestId('clip').first().click()
    await page.getByTestId('smart-reframe').click()
    await expect(page.getByText(/Reframed: following the subject/)).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('remove-background').click()
    await expect.poll(async () => main(await doc(page))[0]!.background?.mode ?? null).toBe('remove')
    const first = main(await doc(page))[0]!
    expect(first.fill).toBe(true)
    expect(first.keyframes.x!.length).toBeGreaterThan(1)
    expect(first.keyframes.x![0]!.v).toBeGreaterThan(first.keyframes.x!.at(-1)!.v)
    expect(first.background?.mode).toBe('remove')
    // The cut-out shows transparency (canvas background) at the frame corners.
    await seek(page, 300_000)
    await expect
      .poll(() =>
        page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
          const px = c.getContext('2d')!.getImageData(4, Math.floor(c.height / 2), 1, 1).data
          return px[0]! + px[1]! + px[2]!
        }),
      )
      .toBeLessThan(30)

    // GIF export + subtitles need captions: add some with the mock transcriber first.
    await rail(page, 'Captions').click()
    await page.getByTestId('generate-captions').click()
    await expect(page.getByText(/Regenerate/)).toBeVisible({ timeout: 30_000 })

    await page.getByTestId('open-export').click()
    await page.getByRole('combobox', { name: 'Format' }).click()
    await page.getByRole('option', { name: 'GIF (no sound)' }).click()
    await expect(page.getByRole('radio', { name: '1080p' })).toBeDisabled()
    const srt = page.waitForEvent('download')
    await page.getByTestId('download-srt').click()
    const srtText = readFileSync(await (await srt).path(), 'utf8')
    expect(srtText).toMatch(/^1\n00:00:\d\d,\d{3} --> /)
    const gif = page.waitForEvent('download', { timeout: 120_000 })
    await page.getByTestId('start-export').click()
    const g = await gif
    expect(g.suggestedFilename()).toMatch(/\.gif$/)
    const head = readFileSync(await g.path())
      .subarray(0, 6)
      .toString('latin1')
    expect(head).toBe('GIF89a')
  })

  test('the assistant applies looks, transitions and stickers', async ({ page }) => {
    test.setTimeout(120_000)
    await editor(page)
    await page
      .getByLabel('Message the assistant')
      .fill('Give it a vintage look with a dissolve transition and a sticker')
    await page.getByTestId('assistant-send').click()
    const card = page.getByTestId('ai-changes')
    await expect(card).toContainText(/3 changes applied/, { timeout: 60_000 })
    await expect(card).toContainText('Applied vintage to 2 clips')
    await expect(card).toContainText('Added dissolve at 1 cut')
    await expect(card).toContainText(/Added a 🔥 sticker/)
    const d = await doc(page)
    expect(main(d).every((c) => c.filter?.id === 'vintage')).toBe(true)
    expect(main(d)[1]!.transition?.kind).toBe('dissolve')
    expect(d.tracks.some((t) => t.clips.some((c) => c.type === 'sticker'))).toBe(true)
    // Fixing its own work: move the sticker, then delete it (no duplicates).
    await page.getByLabel('Message the assistant').fill('Move the sticker')
    await page.getByTestId('assistant-send').click()
    await expect(page.getByTestId('ai-changes').last()).toContainText(
      'Updated the clip: moved to 1s, placed bottom-left',
      {
        timeout: 60_000,
      },
    )
    let stk = (await doc(page)).tracks.flatMap((t) => t.clips).filter((c) => c.type === 'sticker')
    expect(stk).toHaveLength(1)
    expect(stk[0]!.start).toBe(1_000_000)
    await page.getByLabel('Message the assistant').fill('Delete the sticker')
    await page.getByTestId('assistant-send').click()
    await expect(page.getByTestId('ai-changes').last()).toContainText('Deleted 1 clip', { timeout: 60_000 })
    stk = (await doc(page)).tracks.flatMap((t) => t.clips).filter((c) => c.type === 'sticker')
    expect(stk).toHaveLength(0)
    // Undo all reverts the latest request: the deleted sticker comes back.
    await page.getByTestId('ai-changes').last().getByRole('button', { name: 'Undo all' }).click()
    await expect
      .poll(async () => (await doc(page)).tracks.flatMap((t) => t.clips).filter((c) => c.type === 'sticker').length)
      .toBe(1)
  })
})
