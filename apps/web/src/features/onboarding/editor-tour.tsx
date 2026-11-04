import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'

type Step = { selector: string; title: string; body: string }

const STEPS: Step[] = [
  {
    selector: 'nav[aria-label="Tools"]',
    title: 'Add and style',
    body: 'Media, audio, text, captions, stickers, effects, transitions and filters all live here.',
  },
  {
    selector: 'section[aria-label="Preview"]',
    title: 'Preview',
    body: 'What you see is exactly what you export. Drag text and clips to place them, and press Space to play.',
  },
  {
    selector: 'section[aria-label="Timeline"]',
    title: 'Timeline',
    body: 'Drag to move, drag edges to trim, press S to split. Everything can be undone with ⌘/Ctrl+Z.',
  },
  {
    selector: 'aside[aria-label="AI assistant"]',
    title: 'Ask the assistant',
    body: 'Describe an edit in your own words, like “add captions and a title”. Undo all reverts a whole request.',
  },
  {
    selector: '[data-testid="open-export"]',
    title: 'Export',
    body: 'When it looks right, export an MP4 or GIF straight from your browser.',
  },
]

const visible = (el: Element | null): el is HTMLElement => {
  if (!(el instanceof HTMLElement)) return false
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0
}

/** A short, skippable walk through the editor. Non-blocking: the editor stays usable. */
export function EditorTour({ onClose }: { onClose: () => void }) {
  // Measured after mount: the editor renders in the same commit as the tour.
  const [steps, setSteps] = useState<Step[]>([])
  useLayoutEffect(() => setSteps(STEPS.filter((s) => visible(document.querySelector(s.selector)))), [])
  const [i, setI] = useState(0)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const step = steps[i]

  useLayoutEffect(() => {
    if (!step) return
    const measure = () => setRect(document.querySelector(step.selector)?.getBoundingClientRect() ?? null)
    measure()
    addEventListener('resize', measure)
    return () => removeEventListener('resize', measure)
  }, [step])

  // Move focus to each step's title once its card is on screen (screen readers announce it).
  const shownTitle = rect ? step?.title : undefined
  useEffect(() => {
    if (shownTitle) title.current?.focus()
  }, [shownTitle])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [onClose])

  if (!step || !rect) return null
  const card = { w: 320, h: 170, gap: 12 }
  const vw = innerWidth
  const vh = innerHeight
  // Place beside the target where there is room: right, left, below, then above.
  let left = rect.right + card.gap
  let top = rect.top
  if (left + card.w > vw) left = rect.left - card.w - card.gap
  if (left < 8) {
    left = Math.min(Math.max(8, rect.left), vw - card.w - 8)
    top = rect.bottom + card.gap
    if (top + card.h > vh) top = rect.top - card.h - card.gap
  }
  top = Math.min(Math.max(8, top), vh - card.h - 8)
  const last = i === steps.length - 1

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none fixed z-50 rounded-lg ring-2 ring-primary transition-all duration-200"
        style={{ left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8 }}
      />
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        className="fixed z-50 flex w-80 flex-col gap-3 rounded-xl border bg-popover p-4 text-popover-foreground shadow-2xl"
        style={{ left, top }}
        data-testid="editor-tour"
      >
        <p className="text-xs text-muted-foreground">
          {i + 1} of {steps.length}
        </p>
        <h2 id="tour-title" ref={title} tabIndex={-1} className="font-semibold outline-none">
          {step.title}
        </h2>
        <p id="tour-body" className="text-sm text-muted-foreground">
          {step.body}
        </p>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Skip tour
          </Button>
          <div className="flex-1" />
          {i > 0 && (
            <Button variant="outline" size="sm" onClick={() => setI(i - 1)}>
              Back
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => {
              if (last) onClose()
              else setI(i + 1)
            }}
          >
            {last ? 'Done' : 'Next'}
          </Button>
        </div>
      </div>
    </>
  )
}
