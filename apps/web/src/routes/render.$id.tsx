import { ExportCancelled, exportProject, type SourceRef } from '@frameloom/engine/browser'
import { parseProject } from '@frameloom/schema'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { visionProcessors } from '@/features/vision/vision'
import type { RenderOptions } from '@/lib/render'

/**
 * Cloud render runner. A headless Chrome in the render container opens /render/:id#token=…, and this
 * page runs the same export engine as the editor, then uploads the file. The container watches
 * `window.__render` to know when to exit. Nobody visits this page by hand.
 */
export const Route = createFileRoute('/render/$id')({
  ssr: false,
  head: () => ({ meta: [{ title: 'Rendering · Frameloom' }, { name: 'robots', content: 'noindex' }] }),
  component: Runner,
})

type State = { status: 'running' | 'done' | 'error'; stage: string; progress: number; error?: string }

declare global {
  interface Window {
    __render?: State
  }
}

class Gone extends Error {}

function runner(id: string, token: string) {
  const auth = { authorization: `Bearer ${token}` }
  const call = async (body: unknown) => {
    const r = await fetch(`/api/renders/${id}`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    // 409: cancelled (or timed out) on the server. Stop work.
    if (r.status === 409 || r.status === 404) throw new Gone()
    if (!r.ok)
      throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${r.status}`)
  }
  return { auth, call }
}

async function run(id: string, token: string, report: (s: State) => void) {
  const { auth, call } = runner(id, token)
  const ac = new AbortController()
  let lastSent = 0
  let sending: Promise<void> | null = null
  const progress = (p: number, stage: string, force = false) => {
    report({ status: 'running', stage, progress: p })
    const now = performance.now()
    if (!force && (sending || now - lastSent < 2000)) return
    lastSent = now
    sending = call({ action: 'progress', progress: p, stage })
      .catch((e) => {
        if (e instanceof Gone) ac.abort()
      })
      .finally(() => {
        sending = null
      })
  }

  const res = await fetch(`/api/renders/${id}`, { headers: auth })
  if (!res.ok) throw new Gone()
  const job = (await res.json()) as { options: RenderOptions; partSize: number; doc: unknown }
  const doc = parseProject(job.doc)
  await document.fonts.ready
  const resolve = async (assetId: string): Promise<SourceRef> => ({
    url: `/api/media/${encodeURIComponent(assetId)}?render=${encodeURIComponent(id)}`,
    headers: auth,
  })

  // Encode straight to a file on disk (OPFS): an hour of 4K is many GB, far more than fits in memory.
  const dir = await navigator.storage.getDirectory()
  const name = `render-${id}`
  await dir.removeEntry(name).catch(() => {})
  const handle = await dir.getFileHandle(name, { create: true })
  const writable = await handle.createWritable()

  progress(0, 'Rendering', true)
  const out = await exportProject(doc, resolve, {
    writable,
    height: job.options.height,
    fps: job.options.fps,
    format: job.options.format,
    burnCaptions: job.options.burnCaptions,
    processors: visionProcessors,
    signal: ac.signal,
    onProgress: (p) =>
      progress(
        p.phase === 'video' ? p.progress * 0.95 : p.phase === 'finalizing' ? 0.95 : 0,
        p.phase === 'audio' ? 'Mixing audio' : p.phase === 'finalizing' ? 'Finishing file' : 'Rendering',
      ),
  })
  if (ac.signal.aborted) throw new Gone()
  const file = await handle.getFile()

  // Upload in parts, read from disk one part at a time.
  await call({ action: 'begin', mime: out.mime.startsWith('video/webm') ? 'video/webm' : 'video/mp4' })
  const parts: { partNumber: number; etag: string }[] = []
  const total = Math.max(1, Math.ceil(file.size / job.partSize))
  for (let i = 0; i < total; i++) {
    const r = await fetch(`/api/renders/${id}?part=${i + 1}`, {
      method: 'PUT',
      headers: auth,
      body: file.slice(i * job.partSize, (i + 1) * job.partSize),
    })
    if (r.status === 409 || r.status === 404) throw new Gone()
    if (!r.ok) throw new Error(`Upload failed (${r.status})`)
    parts.push(await r.json())
    progress(0.95 + (0.05 * (i + 1)) / total, 'Uploading', i === total - 1)
  }
  await call({ action: 'complete', size: file.size, parts })
  await dir.removeEntry(name).catch(() => {})
}

/**
 * Start the render once per page load. Effects can run twice (React dev mode does it on purpose), and
 * the first run strips the token from the address bar, so a second run must not start another render.
 */
let started: { id: string; state: State } | null = null
const listeners = new Set<(s: State) => void>()

function startOnce(id: string) {
  if (started?.id === id) return started.state
  const token = new URLSearchParams(location.hash.slice(1)).get('token') ?? ''
  // Keep the token out of the address bar (and anything that might copy it from there).
  history.replaceState(null, '', location.pathname)
  const run0: State = { status: 'running', stage: 'Starting', progress: 0 }
  const current = { id, state: run0 }
  started = current
  const report = (s: State) => {
    current.state = s
    window.__render = s
    for (const l of listeners) l(s)
  }
  report(run0)
  run(id, token, report)
    .then(() => report({ status: 'done', stage: 'Done', progress: 1 }))
    .catch(async (e) => {
      if (e instanceof Gone || e instanceof ExportCancelled) {
        report({ status: 'error', stage: 'Stopped', progress: 0, error: 'Cancelled' })
        return
      }
      const message = e instanceof Error ? e.message : String(e)
      await runner(id, token)
        .call({ action: 'fail', error: message })
        .catch(() => {})
      report({ status: 'error', stage: 'Failed', progress: 0, error: message })
    })
  return run0
}

function Runner() {
  const { id } = Route.useParams()
  const [state, setState] = useState<State>({ status: 'running', stage: 'Starting', progress: 0 })

  useEffect(() => {
    listeners.add(setState)
    setState(startOnce(id))
    return () => {
      listeners.delete(setState)
    }
  }, [id])

  return (
    <main className="grid h-dvh place-items-center p-6 text-center text-sm" data-testid="render-runner">
      <div className="flex flex-col gap-1">
        <p className="font-medium" data-testid="render-runner-state" data-status={state.status}>
          {state.stage}
        </p>
        <p className="text-muted-foreground">{Math.round(state.progress * 100)}%</p>
        {state.error && <p className="text-destructive">{state.error}</p>}
      </div>
    </main>
  )
}
