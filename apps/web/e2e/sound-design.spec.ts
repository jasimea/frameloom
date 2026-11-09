import { expect, type Page, test } from '@playwright/test'
import { open, signUp } from './helpers'

type Clip = { id: string; type: string; start: number; duration: number; assetId?: string; name: string }
type Win = {
  __frameloom: { doc: { tracks: { kind: string; name: string; clips: Clip[] }[] }; seek: (us: number) => void }
}
const rail = (page: Page, name: string) => page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name })
const designed = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as Win).__frameloom.doc.tracks
      .filter((t) => t.kind === 'audio' && t.name.startsWith('Sound design'))
      .flatMap((t) => t.clips),
  )

test('sound design: built-in sounds follow the picture and are in the exported audio', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await signUp(page)
  // Built-in sounds are served to signed-in users like any media.
  const r = await page.request.get('/api/media/sfx_whoosh')
  expect(r.status()).toBe(200)
  expect(r.headers()['content-type']).toContain('audio/wav')

  await open(page, '/projects?new=true')
  await page.getByRole('button', { name: 'Create video' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await rail(page, 'Graphics').click()
  await page.getByRole('button', { name: 'Add Big number graphic' }).click()
  const first = await page.evaluate(
    () => (window as unknown as Win).__frameloom.doc.tracks.flatMap((t) => t.clips).find((c) => c.type === 'motion')!,
  )
  const cut = first.start + first.duration
  await page.evaluate((t) => (window as unknown as Win).__frameloom.seek(t), cut)
  await rail(page, 'Graphics').click()
  await page.getByRole('button', { name: 'Add Checklist graphic' }).click()
  await rail(page, 'Transitions').click()
  await page.getByTestId('transition-slide-left').click()

  await rail(page, 'Audio').click()
  await page.getByTestId('add-sound-design').click()
  await expect.poll(async () => (await designed(page)).length).toBeGreaterThan(3)
  const names = (await designed(page)).map((c) => c.name)
  expect(names).toContain('Whoosh')
  expect(names).toContain('Pop in')
  // The project's own audio list stays for the user's files.
  await expect(page.getByTestId('asset-grid')).not.toContainText('Whoosh')

  // Export the audio and listen: loud at the transition, silent where nothing happens.
  await page.getByTestId('open-export').click()
  await page.getByRole('combobox', { name: 'Format' }).click()
  await page.getByRole('option', { name: /Audio/ }).click()
  const dl = page.waitForEvent('download', { timeout: 120_000 })
  await page.getByTestId('start-export').click()
  await dl
  const level = await page.evaluate(async (cutSec) => {
    const href = (document.querySelector('a[download]') as HTMLAnchorElement).href
    const buf = await (await fetch(href)).arrayBuffer()
    const ctx = new OfflineAudioContext(1, 48000, 48000)
    const audio = await ctx.decodeAudioData(buf)
    const ch = audio.getChannelData(0)
    const rms = (from: number, to: number) => {
      let s = 0
      const a = Math.max(0, Math.floor(from * audio.sampleRate))
      const b = Math.min(ch.length, Math.floor(to * audio.sampleRate))
      for (let i = a; i < b; i++) s += ch[i]! * ch[i]!
      return Math.sqrt(s / Math.max(1, b - a))
    }
    return { atCut: rms(cutSec - 0.1, cutSec + 0.2), quiet: rms(cutSec - 1.2, cutSec - 0.8) }
  }, cut / 1e6)
  expect(level.atCut).toBeGreaterThan(0.005)
  expect(level.atCut).toBeGreaterThan(level.quiet * 5)

  await page.keyboard.press('Escape')
  await rail(page, 'Audio').click()
  await page.getByTestId('remove-sound-design').click()
  await expect.poll(async () => (await designed(page)).length).toBe(0)
  expect(errors).toEqual([])
})
