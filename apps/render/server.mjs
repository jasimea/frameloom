// Cloud render machine. One container per render job (see apps/web/src/server/render-container.ts).
//
// POST /run { url, jobId } → 202, then: open `url` (the app's /render/:id page) in headless Google Chrome,
// wait for the page to report done or failed via window.__render, and exit. The page itself loads the
// project, renders it with the editor's export engine and uploads the file; this process only drives
// the browser. Exiting stops the container.
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'

const PORT = Number(process.env.PORT ?? 8080)
// The app also refuses projects longer than an hour; this is the hard stop.
const DEADLINE_MS = Number(process.env.RENDER_DEADLINE_MS ?? 75 * 60_000)
const POLL_MS = 2000

let current = null

const log = (o) => console.log(JSON.stringify({ at: new Date().toISOString(), ...o }))

async function render({ url, jobId }) {
  const started = Date.now()
  const browser = await chromium.launch({
    // Google Chrome, not Chromium: it ships the H.264 / AAC encoders the MP4 export needs.
    channel: 'chrome',
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage'],
  })
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
    page.on('console', (m) => {
      if (m.type() === 'error') log({ jobId, console: m.text().slice(0, 500) })
    })
    page.on('pageerror', (e) => log({ jobId, pageerror: String(e).slice(0, 500) }))
    let crashed = false
    page.on('crash', () => {
      crashed = true
    })
    await page.goto(url, { waitUntil: 'load', timeout: 120_000 })
    let lastStage = ''
    for (;;) {
      if (crashed) throw new Error('The browser tab crashed (out of memory?)')
      if (Date.now() - started > DEADLINE_MS) throw new Error('Render took too long')
      const s = await page.evaluate(() => window.__render ?? null).catch(() => null)
      if (s && s.stage !== lastStage) {
        lastStage = s.stage
        log({ jobId, stage: s.stage, progress: s.progress })
      }
      if (s?.status === 'done') return log({ jobId, done: true, seconds: Math.round((Date.now() - started) / 1000) })
      if (s?.status === 'error') return log({ jobId, failed: s.error })
      await new Promise((r) => setTimeout(r, POLL_MS))
    }
  } finally {
    await browser.close().catch(() => {})
  }
}

createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200).end(current ? 'busy' : 'idle')
    return
  }
  if (req.method !== 'POST' || req.url !== '/run') {
    res.writeHead(404).end()
    return
  }
  let body = ''
  req.on('data', (c) => {
    body += c
  })
  req.on('end', () => {
    let job
    try {
      job = JSON.parse(body)
      if (typeof job.url !== 'string' || !/^https?:\/\//.test(job.url)) throw new Error('bad url')
    } catch {
      res.writeHead(400).end('Bad request')
      return
    }
    if (current) {
      res.writeHead(409).end('Busy')
      return
    }
    res.writeHead(202).end('Started')
    log({ jobId: job.jobId, start: true })
    current = render(job)
      .catch((e) => log({ jobId: job.jobId, error: String(e?.message ?? e) }))
      // One job per container: exit so the container stops and frees its resources.
      .finally(() => setTimeout(() => process.exit(0), 500))
  })
}).listen(PORT, () => log({ listening: PORT }))
