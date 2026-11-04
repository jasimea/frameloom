import { useEffect } from 'react'

/**
 * Register the service worker (installable app + offline page). Production always; in dev only
 * when localStorage 'frameloom:sw' = 'on' (tests), so it never gets in the way of hot reload.
 */
export function useServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const wanted = !import.meta.env.DEV || localStorage.getItem('frameloom:sw') === 'on'
    if (!wanted) return
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {})
  }, [])
}
