import { addMotion, motionTemplate, renderFrame } from '@frameloom/engine'
import { emptyProject, type Project } from '@frameloom/schema'
import { useEffect, useMemo, useRef } from 'react'

/** A small 4:3 project with one motion graphic, for gallery thumbnails. */
function thumbProject(template: string, brand: Project['brand']): Project {
  const p = emptyProject('thumb', 'thumb', '16:9')
  p.canvas = { ...p.canvas, width: 1200, height: 900, background: '#1f2937' }
  p.brand = brand
  addMotion(p, template, 0)
  return p
}

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Live thumbnail of a motion template: a still at its most telling moment, animating while
 * `playing` (hover/focus). Static when the user prefers reduced motion.
 */
export function MotionThumb({
  template,
  playing,
  brand = null,
}: {
  template: string
  playing: boolean
  brand?: Project['brand']
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const p = useMemo(() => thumbProject(template, brand), [template, brand])
  const dur = (motionTemplate(template)?.defaultDuration ?? 3) * 1e6

  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    const draw = (t: number) => renderFrame(ctx, p, t, () => null, { width: c.width, height: c.height })
    if (!playing || reducedMotion()) {
      draw(Math.round(dur * 0.7))
      return
    }
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      draw(((now - t0) * 1000) % dur)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [p, playing, dur])

  return <canvas ref={ref} width={320} height={240} className="size-full" aria-hidden />
}
