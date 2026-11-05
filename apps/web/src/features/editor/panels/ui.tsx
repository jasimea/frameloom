import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

/** Range input that previews while dragging and records one undo step on release. */
export function Slider(props: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  format?: (v: number) => string
  onPreview: (v: number) => void
  onCommit: (v: number) => void
}) {
  const id = useId()
  const [v, setV] = useState(props.value)
  const dragging = useRef(false)
  useEffect(() => {
    if (!dragging.current) setV(props.value)
  }, [props.value])
  const commit = () => {
    if (!dragging.current) return
    dragging.current = false
    props.onCommit(v)
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-sm">
        <label htmlFor={id}>{props.label}</label>
        <span className="font-mono text-xs text-muted-foreground tabular">{props.format ? props.format(v) : v}</span>
      </div>
      <input
        id={id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={v}
        className="w-full accent-primary"
        onPointerDown={() => {
          dragging.current = true
        }}
        onChange={(e) => {
          const n = Number(e.target.value)
          dragging.current = true
          setV(n)
          props.onPreview(n)
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
    </div>
  )
}

export function Section({
  title,
  children,
  action,
}: {
  title: string
  children: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

/** Panel header used by the creative panels. */
export function PanelHeader({ title, hint }: { title: string; hint?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-base font-semibold">{title}</h2>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** Selectable tile used by the filter/effect/transition/animation grids. */
export function Tile(props: {
  label: string
  active?: boolean
  onClick: () => void
  children?: React.ReactNode
  testId?: string
  disabled?: boolean
  /** Accessible name when it should say more than the label (e.g. "Add Chat graphic"). */
  ariaLabel?: string
}) {
  return (
    <button
      type="button"
      aria-label={props.ariaLabel}
      aria-pressed={props.active}
      disabled={props.disabled}
      data-testid={props.testId}
      onClick={props.onClick}
      className={cn(
        'group flex flex-col gap-1.5 rounded-lg p-1 text-left text-xs font-medium transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50',
        props.active && 'bg-primary/10 text-primary-text',
      )}
    >
      <span
        className={cn(
          'relative grid aspect-[4/3] w-full place-items-center overflow-hidden rounded-md border bg-muted',
          props.active && 'border-primary ring-1 ring-primary',
        )}
      >
        {props.children}
      </span>
      <span className="truncate px-0.5">{props.label}</span>
    </button>
  )
}
