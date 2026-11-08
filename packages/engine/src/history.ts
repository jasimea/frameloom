import type { Project } from '@frameloom/schema'
import { applyPatches, type Draft, enablePatches, type Patch, produce, produceWithPatches } from 'immer'

enablePatches()

export type Recipe = (draft: Draft<Project>) => void

export interface HistoryEntry {
  label: string
  source: 'user' | 'ai'
  patches: Patch[]
  inverse: Patch[]
  at: number
}

export interface HistorySnapshot {
  doc: Project
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
  /** Increments on every committed change (not on transient previews). */
  revision: number
}

/**
 * Undo/redo for the project document using Immer patches.
 * `preview()` shows a change without recording it (for drags); `apply()` records one step.
 */
export class History {
  private base: Project
  private current: Project
  private past: HistoryEntry[] = []
  private future: HistoryEntry[] = []
  private listeners = new Set<() => void>()
  private snapshot: HistorySnapshot
  revision = 0
  /**
   * Runs after every recorded change, inside the same undo step: keeps derived parts of the
   * document in line with the edit (e.g. the brand watermark spanning the whole video).
   */
  normalize?: (draft: Draft<Project>, before: Project) => void

  constructor(
    doc: Project,
    private limit = 200,
  ) {
    this.base = doc
    this.current = doc
    this.snapshot = this.makeSnapshot()
  }

  get doc() {
    return this.current
  }

  /** Replace the whole document and clear history (e.g. loading a project). */
  reset(doc: Project) {
    this.base = doc
    this.current = doc
    this.past = []
    this.future = []
    this.emit()
  }

  /** Record one undoable step. Returns whatever the recipe returns. */
  apply<T = void>(label: string, recipe: (d: Draft<Project>) => T, source: 'user' | 'ai' = 'user'): T {
    let result: T | undefined
    const before = this.base
    const [next, patches, inverse] = produceWithPatches(this.base, (d) => {
      result = recipe(d)
      this.normalize?.(d, before)
    })
    if (patches.length) {
      this.past.push({ label, source, patches, inverse, at: Date.now() })
      if (this.past.length > this.limit) this.past.shift()
      this.future = []
      this.base = next
      this.revision++
    }
    this.current = this.base
    this.emit()
    return result as T
  }

  /**
   * Change data the app works out (e.g. where faces are), not the user: saved with the project but
   * not an undo step. Undo/redo stay consistent because their patches never touch these fields.
   */
  annotate(recipe: Recipe) {
    const next = produce(this.base, recipe)
    if (next === this.base) return
    this.base = next
    this.current = next
    this.revision++
    this.emit()
  }

  /** Show a change without recording it. Call apply() or cancelPreview() afterwards. */
  preview(recipe: Recipe) {
    this.current = produce(this.base, recipe)
    this.emit()
  }

  cancelPreview() {
    if (this.current !== this.base) {
      this.current = this.base
      this.emit()
    }
  }

  undo() {
    const e = this.past.pop()
    if (!e) return null
    this.base = applyPatches(this.base, e.inverse)
    this.current = this.base
    this.future.push(e)
    this.revision++
    this.emit()
    return e.label
  }

  redo() {
    const e = this.future.pop()
    if (!e) return null
    this.base = applyPatches(this.base, e.patches)
    this.current = this.base
    this.past.push(e)
    this.revision++
    this.emit()
    return e.label
  }

  /** Undo every step back to (and including) the first step with this label group marker. */
  undoMany(count: number) {
    for (let i = 0; i < count; i++) if (!this.undo()) break
  }

  entries() {
    return [...this.past]
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getSnapshot = () => this.snapshot

  private makeSnapshot(): HistorySnapshot {
    return {
      doc: this.current,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      undoLabel: this.past.at(-1)?.label ?? null,
      redoLabel: this.future.at(-1)?.label ?? null,
      revision: this.revision,
    }
  }

  private emit() {
    this.snapshot = this.makeSnapshot()
    for (const l of this.listeners) l()
  }
}
