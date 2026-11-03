import { useEffect } from 'react'
import { useEditor } from './context'
import { ExportDialog, useExportDialog } from './export-dialog'
import { EditorHeader } from './header'
import { MobileBar } from './mobile-bar'
import { LeftPanel } from './panels/left-panel'
import { Preview } from './preview'
import { AssistantRail, ToolRail } from './rail'
import { Timeline } from './timeline'

function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

export function Editor() {
  const ed = useEditor()
  const exportDialog = useExportDialog()

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (isTyping(e)) return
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
        <div className="flex min-w-0 flex-1 flex-col">
          <Preview />
          <Timeline />
          <MobileBar />
        </div>
        <AssistantRail />
      </div>
      <ExportDialog {...exportDialog} />
    </div>
  )
}
