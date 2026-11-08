#!/usr/bin/env node
/**
 * Check a project's layout the way the Export dialog does, and save what was checked so you can see it.
 *
 *   node scripts/check-frames.mjs <projectId> [--vision] [--preview-fix] [--out <dir>]
 *
 * Needs the dev server running (pnpm dev, http://localhost:3000). Opens the project read-only in a
 * hidden Chrome, then for each key moment (the same ones the app picks):
 *   1. renders the frame with the app's renderer and saves it as a JPEG,
 *   2. runs the layout check (geometry, no AI),
 *   3. with --vision: sends the frame to the vision model through the app (/api/ai/frame-check),
 *      exactly as the "Look" button does, and records its answer and how long it took.
 * With --preview-fix: also renders each frame after the Export dialog's Fix button, applied to an
 * in-memory copy (the project itself is never changed), next to the original.
 * Writes report.html (every frame with its results), report.png (a picture of it) and results.json.
 *
 * Sign-in: FRAMELOOM_EMAIL / FRAMELOOM_PASSWORD (defaults to the local demo account).
 * Nothing is changed in the project.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const args = process.argv.slice(2)
const projectId = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--out')
if (!projectId) {
  console.error('Usage: node scripts/check-frames.mjs <projectId> [--vision] [--preview-fix] [--out <dir>]')
  process.exit(1)
}
const vision = args.includes('--vision')
const previewFix = args.includes('--preview-fix')
const outDir = resolve(args.includes('--out') ? args[args.indexOf('--out') + 1] : `frame-check-${projectId}`)
const BASE = process.env.FRAMELOOM_URL ?? 'http://localhost:3000'
const EMAIL = process.env.FRAMELOOM_EMAIL ?? 'demo@frameloom.test'
const PASSWORD = process.env.FRAMELOOM_PASSWORD ?? 'frameloom-demo-2026'
mkdirSync(outDir, { recursive: true })
// The engine as the dev server serves it (same code the app runs).
const ENGINE = `/@fs${resolve(dirname(fileURLToPath(import.meta.url)), '../../../packages/engine/src/index.ts')}`

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ baseURL: BASE, viewport: { width: 1400, height: 900 } })
const page = await context.newPage()
page.on('pageerror', (e) => console.log('page error:', String(e).slice(0, 200)))

const signIn = await page.request.post('/api/auth/sign-in/email', {
  data: { email: EMAIL, password: PASSWORD },
  headers: { origin: BASE },
})
if (!signIn.ok()) throw new Error(`Sign-in failed (${signIn.status()}). Set FRAMELOOM_EMAIL / FRAMELOOM_PASSWORD.`)
await page.goto(`/edit/${projectId}`)
await page.waitForFunction(() => !!window.__frameloom, null, { timeout: 60_000 })
console.log(`Opened project ${projectId}${vision ? ' (with the vision model)' : ''}`)

// 1. The moments the app checks, and the layout check (both from the app's own code).
const plan = await page.evaluate(async (ENGINE) => {
  const { checkMoments } = await import('/src/features/ai-tools/frame-moments.ts')
  const { layoutIssues } = await import(ENGINE)
  const doc = window.__frameloom.doc
  return {
    name: doc.name,
    canvas: doc.canvas,
    moments: checkMoments(doc),
    issues: layoutIssues(doc),
  }
}, ENGINE)
console.log(`${plan.moments.length} moments to check; layout check found ${plan.issues.length} problem(s)`)
for (const i of plan.issues) console.log(`  layout ${(i.t / 1e6).toFixed(1)}s  ${i.message}`)

// Fix applied to a copy (never saved), to show where the Fix button would move things.
const fixedIssues = previewFix
  ? await page.evaluate(async (ENGINE) => {
      const { fixLayout, layoutIssues } = await import(ENGINE)
      const copy = structuredClone(window.__frameloom.doc)
      for (const id of new Set(layoutIssues(copy).map((i) => i.clipId))) fixLayout(copy, id)
      window.__fixedCopy = copy
      return layoutIssues(copy)
    }, ENGINE)
  : null
if (fixedIssues) {
  console.log(`after Fix (copy only): ${fixedIssues.length} problem(s) left`)
  for (const i of fixedIssues) console.log(`  layout ${(i.t / 1e6).toFixed(1)}s  ${i.message}`)
}

// 2. Each moment: render the frame (and ask the vision model).
const results = []
for (const [n, m] of plan.moments.entries()) {
  const r = await page.evaluate(
    async ({ m, vision }) => {
      const fc = await import('/src/features/ai-tools/frame-check.ts')
      const ed = window.__frameloom
      const image = await fc.renderCheckFrame(ed.doc, m.t, ed.frames)
      const texts = fc.screenTexts(ed.doc, m.t)
      const fixed = window.__fixedCopy ? await fc.renderCheckFrame(window.__fixedCopy, m.t, ed.frames) : null
      if (!vision) return { image, texts, fixed }
      const t0 = performance.now()
      try {
        const problems = await fc.checkFrame(image, texts, {})
        return { image, texts, fixed, problems, seconds: (performance.now() - t0) / 1000 }
      } catch (e) {
        return { image, texts, fixed, error: String(e?.message ?? e), seconds: (performance.now() - t0) / 1000 }
      }
    },
    { m, vision },
  )
  const file = `frame-${String(n + 1).padStart(2, '0')}-${(m.t / 1e6).toFixed(1)}s.jpg`
  writeFileSync(join(outDir, file), Buffer.from(r.image.split(',')[1], 'base64'))
  let fixedFile
  if (r.fixed) {
    fixedFile = file.replace('.jpg', '-fixed.jpg')
    writeFileSync(join(outDir, fixedFile), Buffer.from(r.fixed.split(',')[1], 'base64'))
  }
  const layout = plan.issues.filter((i) => Math.abs(i.t - m.t) < 1.5e6).map((i) => i.message)
  results.push({
    ...m,
    file,
    fixedFile,
    texts: r.texts,
    layout,
    vision: r.problems,
    error: r.error,
    seconds: r.seconds,
  })
  console.log(
    `frame ${n + 1}/${plan.moments.length} at ${(m.t / 1e6).toFixed(1)}s (${m.label})` +
      (vision
        ? r.error
          ? `  vision ERROR: ${r.error}`
          : `  vision ${r.seconds.toFixed(0)}s: ${r.problems.length ? r.problems.join(' | ') : 'nothing'}`
        : ''),
  )
}

// 3. Report.
writeFileSync(join(outDir, 'results.json'), JSON.stringify({ project: projectId, ...plan, results }, null, 2))
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const html = `<!doctype html><meta charset="utf-8"><title>Frame check: ${esc(plan.name)}</title>
<body style="margin:0;padding:20px;background:#161616;color:#eee;font:14px -apple-system,system-ui,sans-serif">
<h2 style="margin:0 0 4px">Frame check: ${esc(plan.name)}</h2>
<p style="color:#999;margin:0 0 16px">${plan.canvas.width}×${plan.canvas.height} · ${results.length} frames ·
layout check: ${plan.issues.length ? `<b style="color:#fb4">${plan.issues.length} problem(s)</b>` : '<b style="color:#4c4">nothing found</b>'}
${vision ? '· vision model answers in blue' : '· run with --vision to add the vision model'}</p>
${plan.issues.length ? `<ul style="color:#fb4;margin:0 0 16px">${plan.issues.map((i) => `<li>${(i.t / 1e6).toFixed(1)}s: ${esc(i.message)}</li>`).join('')}</ul>` : ''}
<div style="display:flex;flex-wrap:wrap;gap:14px">${results
  .map(
    (r) => `<div style="width:${r.fixedFile ? 452 : 220}px">
<div style="display:flex;gap:12px"><div><img src="${r.file}" style="width:220px;border-radius:6px;display:block;background:#000">${r.fixedFile ? '<div style="color:#999;font-size:12px;margin-top:2px">Now</div>' : ''}</div>
${r.fixedFile ? `<div><img src="${r.fixedFile}" style="width:220px;border-radius:6px;display:block;background:#000"><div style="color:#4c4;font-size:12px;margin-top:2px">After Fix (preview, not saved)</div></div>` : ''}</div>
<div style="color:#999;margin-top:6px">${(r.t / 1e6).toFixed(1)}s · ${esc(r.label)}</div>
<div style="margin-top:4px;color:${r.layout.length ? '#fb4' : '#4c4'}">Layout: ${r.layout.length ? r.layout.map(esc).join('<br>') : 'OK'}</div>
${vision ? `<div style="margin-top:4px;color:#6af">Vision${r.seconds ? ` (${r.seconds.toFixed(0)}s)` : ''}: ${r.error ? `error: ${esc(r.error)}` : r.vision?.length ? r.vision.map(esc).join('<br>') : 'nothing'}</div>` : ''}
</div>`,
  )
  .join('')}</div></body>`
writeFileSync(join(outDir, 'report.html'), html)
const shot = await context.newPage()
await shot.goto(`file://${join(outDir, 'report.html')}`)
await shot.screenshot({ path: join(outDir, 'report.png'), fullPage: true })
await browser.close()
console.log(`\nReport: ${join(outDir, 'report.html')}\nPicture: ${join(outDir, 'report.png')}`)
