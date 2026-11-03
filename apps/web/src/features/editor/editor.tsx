import { useEffect } from 'react'
import { AssistantPanel } from '@/features/assistant/assistant-panel'
import { useEditor, useUI } from './context'
import { ExportDialog, useExportDialog } from './export-dialog'
import { EditorHeader } from './header'
import { MobileBar } from './mobile-bar'
import { LeftPanel } from './panels/left-panel'
import { Preview } from './preview'
import { ToolRail } from './rail'
import { Timeline } from './timeline'
import { TranscriptView } from './transcript-view'

function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

export function Editor() {
  const ed = useEditor()
  const exportDialog = useExportDialog()
  const view = useUI((s) => s.view)

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (isTyping(e)) return
      const transcript = ed.ui.getState().view === 'transcript'
      const mod = e.metaKey || e.ctrlKey
      if (e.code === 'Space') {
        e.preventDefault()
        ed.togglePlay()
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) ed.redo()
        else ed.undo()
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        ed.redo()
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        ed.duplicateSelection()
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void ed.saveNow()
      } else if (transcript && (e.key === 'Backspace' || e.key === 'Delete' || e.key.toLowerCase() === 's')) {
        // The transcript view handles its own editing keys.
      } else if (!mod && e.key.toLowerCase() === 's') {
        ed.split()
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault()
        ed.deleteSelection(!e.shiftKey)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        ed.stepFrames(e.shiftKey ? -ed.doc.canvas.fps : -1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        ed.stepFrames(e.shiftKey ? ed.doc.canvas.fps : 1)
      } else if (e.key === 'Home') {
        ed.seek(0)
      } else if (e.key === 'Escape') {
        ed.select([])
      }
    }
    window.addEventListener('keydown', onKey)
    const beforeUnload = (e: BeforeUnloadEvent) => {
      const s = ed.ui.getState().save
      if (s === 'unsaved' || s === 'saving') e.preventDefault()
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [ed])

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <EditorHeader onExport={exportDialog.open} />
      <div className="flex min-h-0 flex-1">
        <ToolRail />
        <LeftPanel />
        {view === 'transcript' ? (
          <div className="flex min-w-0 flex-1 flex-col lg:flex-row">
            {/* Below lg the preview sits above the transcript so phones keep a picture. */}
            <aside className="flex h-[42%] shrink-0 flex-col border-b lg:order-last lg:h-auto lg:w-[420px] lg:border-b-0 lg:border-l">
              <Preview />
            </aside>
            <TranscriptView />
            <MobileBar />
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <Preview />
            <Timeline />
            <MobileBar />
          </div>
        )}
        <AssistantPanel />
      </div>
      <ExportDialog {...exportDialog} />
    </div>
  )
}
