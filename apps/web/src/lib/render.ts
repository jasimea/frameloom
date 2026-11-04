import { z } from 'zod'

/** Cloud render: options, limits and statuses shared by the editor, the server and the runner page. */
export const RenderOptions = z.object({
  /** Short edge, as in the browser export. */
  height: z.union([z.literal(480), z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]),
  format: z.enum(['mp4', 'webm']),
  burnCaptions: z.boolean(),
})
export type RenderOptions = z.infer<typeof RenderOptions>

export const RENDER_STATUSES = ['queued', 'running', 'done', 'error', 'cancelled'] as const
export type RenderStatus = (typeof RENDER_STATUSES)[number]
export const isActive = (s: string) => s === 'queued' || s === 'running'

/** Longest timeline a cloud render takes (the container stops after this much work anyway). */
export const MAX_RENDER_MINUTES = 60
/** Renders running at once per workspace. */
export const MAX_ACTIVE_RENDERS = 2
/** A runner that hasn't reported for this long is treated as dead. */
export const RENDER_STALE_MS = 5 * 60_000
/** Finished files are kept this long, then deleted by the daily maintenance job. */
export const RENDER_KEEP_DAYS = 7
/** Output upload part size (R2 needs ≥ 5 MiB for every part but the last; Workers take ≤ 100 MB bodies). */
export const RENDER_PART_SIZE = 10 * 1024 * 1024

/** Progress is stored in D1 as an integer per-mille. */
export const toPermille = (p: number) => Math.round(Math.max(0, Math.min(1, p)) * 1000)

export interface RenderSummary {
  id: string
  projectId: string
  projectName: string
  status: RenderStatus
  progress: number
  stage: string
  error: string | null
  fileName: string
  size: number | null
  createdAt: number
  finishedAt: number | null
  options: RenderOptions
}
