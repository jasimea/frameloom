import { FileText, Plus, Rows3, Scissors, Trash2, Type } from 'lucide-react'
import { useRef } from 'react'
import { useEditor, useUI } from './context'

/** Minimal phone toolbar; the full mobile editor arrives in phase 8. */
export function MobileBar() {
  const ed = useEditor()
  const hasSel = useUI((s) => s.selection.length > 0)
  const view = useUI((s) => s.view)
  const input = useRef<HTMLInputElement>(null)
  const btn =
    'flex h-14 w-16 flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-medium text-muted-foreground active:bg-accent disabled:opacity-40'
  return (
    <nav
      aria-label="Edit tools"
      className="flex shrink-0 items-center justify-around border-t bg-sidebar px-2 pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <button type="button" className={btn} onClick={() => input.current?.click()}>
        <Plus className="size-5" />
        Add media
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept="video/*,image/*,audio/*"
        onChange={(e) => {
          if (e.target.files?.length) void ed.importFiles([...e.target.files], { addToTimeline: true })
          e.target.value = ''
        }}
      />
      <button
        type="button"
        className={btn}
        aria-label={view === 'transcript' ? 'Switch to timeline' : 'Switch to transcript'}
        onClick={() => {
          ed.player?.pause()
          ed.ui.setState({ view: view === 'transcript' ? 'timeline' : 'transcript' })
        }}
      >
        {view === 'transcript' ? <Rows3 className="size-5" /> : <FileText className="size-5" />}
        {view === 'transcript' ? 'Timeline' : 'Transcript'}
      </button>
      <button type="button" className={btn} onClick={() => ed.addText('heading')}>
        <Type className="size-5" />
        Text
      </button>
      <button type="button" className={btn} onClick={() => ed.split()}>
        <Scissors className="size-5" />
        Split
      </button>
      <button type="button" className={btn} onClick={() => ed.deleteSelection()} disabled={!hasSel}>
        <Trash2 className="size-5" />
        Delete
      </button>
    </nav>
  )
}
