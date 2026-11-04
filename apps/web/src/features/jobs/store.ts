import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'

/**
 * Activity center: long-running AI work (transcribing, finding highlights, building drafts…).
 * Jobs run in this tab (the heavy lifting is on-device), survive navigation between pages,
 * and finished jobs are remembered across reloads.
 */
export type JobKind = 'shorts' | 'script' | 'translate' | 'dub' | 'broll' | 'export'
export type JobStatus = 'running' | 'done' | 'error' | 'cancelled' | 'interrupted'

export interface JobResult {
  label: string
  href: string
}

export interface Job {
  id: string
  kind: JobKind
  title: string
  status: JobStatus
  progress: number
  stage: string
  startedAt: number
  finishedAt?: number
  results?: JobResult[]
  error?: string
}

export interface JobControl {
  signal: AbortSignal
  progress: (p: number, stage?: string) => void
}

const KEY = 'frameloom:jobs'
const KEEP = 20

function load(): Job[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const jobs = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Job[]
    // Anything that was running when the tab closed didn't finish.
    return jobs.map((j) =>
      j.status === 'running' ? { ...j, status: 'interrupted' as const, stage: 'Stopped when the tab closed' } : j,
    )
  } catch {
    return []
  }
}

export const jobStore = createStore<{ jobs: Job[]; seen: number }>(() => ({ jobs: load(), seen: Date.now() }))
const controllers = new Map<string, AbortController>()

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(jobStore.getState().jobs.slice(0, KEEP)))
  } catch {}
}

function patch(id: string, p: Partial<Job>) {
  jobStore.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) }))
  persist()
}

export class JobCancelled extends Error {
  constructor() {
    super('Cancelled')
  }
}

/** Start a job; `run` reports progress and returns links to what it made. */
export function startJob(
  kind: JobKind,
  title: string,
  run: (ctl: JobControl) => Promise<JobResult[]>,
): { id: string; done: Promise<JobResult[]> } {
  const id = `job_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const ac = new AbortController()
  controllers.set(id, ac)
  jobStore.setState((s) => ({
    jobs: [
      { id, kind, title, status: 'running' as const, progress: 0, stage: 'Starting…', startedAt: Date.now() },
      ...s.jobs,
    ].slice(0, KEEP),
  }))
  persist()
  let last = 0
  const done = run({
    signal: ac.signal,
    progress: (p, stage) => {
      if (ac.signal.aborted) throw new JobCancelled()
      const now = performance.now()
      // Throttle store updates; always pass stage changes through.
      if (stage || now - last > 150 || p >= 1) {
        last = now
        patch(id, { progress: Math.max(0, Math.min(1, p)), ...(stage ? { stage } : {}) })
      }
    },
  })
    .then((results) => {
      patch(id, { status: 'done', progress: 1, stage: 'Done', results, finishedAt: Date.now() })
      return results
    })
    .catch((e) => {
      const cancelled = ac.signal.aborted || e instanceof JobCancelled
      patch(id, {
        status: cancelled ? 'cancelled' : 'error',
        error: cancelled ? undefined : e instanceof Error ? e.message : String(e),
        stage: cancelled ? 'Cancelled' : 'Failed',
        finishedAt: Date.now(),
      })
      throw e
    })
    .finally(() => controllers.delete(id))
  return { id, done }
}

export function cancelJob(id: string) {
  controllers.get(id)?.abort()
}

export function clearFinished() {
  jobStore.setState((s) => ({ jobs: s.jobs.filter((j) => j.status === 'running') }))
  persist()
}

export function markSeen() {
  jobStore.setState({ seen: Date.now() })
}

export function useJobs() {
  return useStore(jobStore)
}
