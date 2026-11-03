import { createContext, useCallback, useContext, useEffect, useState } from 'react'

export type ThemeMode = 'dark' | 'light' | 'system'
const KEY = 'frameloom-theme'

/** Runs before hydration to avoid a flash of the wrong theme. */
export const THEME_INIT_SCRIPT = `(function(){try{var m=localStorage.getItem('${KEY}')||'dark';var r=m==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):m;var d=document.documentElement;d.classList.remove('light','dark');d.classList.add(r);}catch(e){}})();`

function resolve(mode: ThemeMode): 'dark' | 'light' {
  if (mode !== 'system') return mode
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

const Ctx = createContext<{ mode: ThemeMode; resolved: 'dark' | 'light'; setMode: (m: ThemeMode) => void }>({
  mode: 'dark',
  resolved: 'dark',
  setMode: () => {},
})

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('dark')
  const [resolved, setResolved] = useState<'dark' | 'light'>('dark')

  useEffect(() => {
    const stored = (localStorage.getItem(KEY) as ThemeMode | null) ?? 'dark'
    setModeState(stored)
    setResolved(resolve(stored))
    document.documentElement.dataset.hydrated = 'true'
  }, [])

  const setMode = useCallback((m: ThemeMode) => {
    localStorage.setItem(KEY, m)
    setModeState(m)
    const r = resolve(m)
    setResolved(r)
    const el = document.documentElement
    el.classList.remove('light', 'dark')
    el.classList.add(r)
  }, [])

  return <Ctx.Provider value={{ mode, resolved, setMode }}>{children}</Ctx.Provider>
}

export const useTheme = () => useContext(Ctx)
