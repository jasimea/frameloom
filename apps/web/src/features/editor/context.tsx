import { createContext, useContext, useSyncExternalStore } from 'react'
import { useStore } from 'zustand'
import type { EditorController, EditorUI } from './controller'

const Ctx = createContext<EditorController | null>(null)
export const EditorProvider = Ctx.Provider

export function useEditor() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useEditor outside EditorProvider')
  return c
}

export function useUI<T>(selector: (s: EditorUI) => T): T {
  return useStore(useEditor().ui, selector)
}

/** Current document + undo/redo availability. */
export function useDoc() {
  const h = useEditor().history
  return useSyncExternalStore(h.subscribe, h.getSnapshot, h.getSnapshot)
}
