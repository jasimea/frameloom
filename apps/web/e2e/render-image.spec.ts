import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny'
import { open, signUp } from './helpers'

/**
 * The real cloud render machine: runs the apps/render image (headless Google Chrome) against this
 * dev server and checks the file it produces. Needs Docker on an x86-64 host (Chrome doesn't run
 * under QEMU emulation), so it only runs when RENDER_IMAGE names a built image. CI's `render-image`
 * job does this:
 *
 *   docker build -t frameloom-render apps/render
 *   RENDER_IMAGE=frameloom-render pnpm --filter web exec playwright test e2e/render-image.spec.ts
 */
const IMAGE = process.env.RENDER_IMAGE
const NAME = 'frameloom-render-e2e'
const fx = (n: string) => join(import.meta.dirname, 'fixtures', n)
const sh = (cmd: string) => execSync(cmd, { encoding: 'utf8' }).trim()

test.skip(!IMAGE, 'Set RENDER_IMAGE to a built apps/render image (x86-64 Docker host)')

test.afterAll(() => {
  if (IMAGE) sh(`docker rm -f ${NAME} >/dev/null 2>&1 || true`)
})

test('render image: headless Chrome renders a job to an H.264/AAC MP4 and exits', async ({ page }) => {
  test.setTimeout(600_000)
  await signUp(page)
  expect((await page.request.post('/api/dev/plan', { data: { plan: 'pro' } })).status()).toBe(200)
  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill('Machine check')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as { __frameloom: unknown }).__frameloom)
  await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await page.getByRole('button', { name: 'Audio', exact: true }).click()
  await page.getByTestId('audio-input').setInputFiles(fx('tone.m4a'))
  await page.getByRole('button', { name: 'Add tone.m4a to timeline' }).click()
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 })

  // The audio (5 s) runs past the video (4 s); the export covers the whole timeline.
  const expected = await page.evaluate(() => {
    const doc = (
      window as unknown as { __frameloom: { doc: { tracks: { clips: { start: number; duration: number }[] }[] } } }
    ).__frameloom.doc
    let end = 0
    for (const t of doc.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration)
    return end / 1e6
  })
  await page.getByTestId('open-export').click()
  await page.getByRole('radio', { name: 'Cloud' }).click()
  await page.getByRole('radio', { name: '720p' }).click()
  await page.getByTestId('start-export').click()
  const status = page.getByTestId('cloud-render')
  const id = (await status.getAttribute('data-render-id'))!
  const { url } = (await (await page.request.post('/api/dev/render-url', { data: { id } })).json()) as { url: string }

  // Host networking: the container reaches this dev server at localhost:3000, like APP_URL in production.
  sh(`docker rm -f ${NAME} >/dev/null 2>&1 || true`)
  sh(`docker run -d --name ${NAME} --network host ${IMAGE}`)
  await expect
    .poll(async () => (await fetch('http://localhost:8080/health').catch(() => null))?.status, { timeout: 60_000 })
    .toBe(200)
  const run = await fetch('http://localhost:8080/run', { method: 'POST', body: JSON.stringify({ url, jobId: id }) })
  expect(run.status).toBe(202)

  await expect(status).toHaveAttribute('data-status', /done|error/, { timeout: 540_000 })
  const logs = sh(`docker logs ${NAME} 2>&1 | tail -20`)
  console.log(logs)
  await expect(status).toHaveAttribute('data-status', 'done')

  const bytes = await (await page.request.get(`/api/renders/${id}/file`)).body()
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes) })
  const v = await input.getPrimaryVideoTrack()
  const a = await input.getPrimaryAudioTrack()
  expect(v?.codec).toBe('avc')
  expect(v?.displayWidth).toBe(720)
  expect(a?.codec).toBe('aac')
  expect(Math.abs((await input.computeDuration()) - expected)).toBeLessThan(0.15)

  // One job per container: the process exits, which stops the container.
  await expect.poll(() => sh(`docker inspect -f '{{.State.Running}}' ${NAME}`), { timeout: 30_000 }).toBe('false')
})
