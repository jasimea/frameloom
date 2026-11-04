import { useEffect } from 'react'

const MAX_PER_PAGE = 10
let sent = 0
const seen = new Set<string>()

/** Send an unexpected browser error to /api/errors (deduplicated, at most 10 per page load). */
export function reportClientError(err: unknown) {
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'Unknown error')
  const key = `${e.name}:${e.message}`
  if (sent >= MAX_PER_PAGE || seen.has(key)) return
  // Browser noise that is not ours to fix.
  if (/ResizeObserver loop|Script error\.?$|AbortError|The user aborted/.test(key)) return
  seen.add(key)
  sent++
  const body = JSON.stringify({ message: e.message, name: e.name, stack: e.stack, url: location.pathname })
  if (navigator.sendBeacon?.('/api/errors', new Blob([body], { type: 'application/json' }))) return
  void fetch('/api/errors', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => {})
}

export function useErrorReporting() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => reportClientError(e.error ?? e.message)
    const onRejection = (e: PromiseRejectionEvent) => reportClientError(e.reason)
    addEventListener('error', onError)
    addEventListener('unhandledrejection', onRejection)
    return () => {
      removeEventListener('error', onError)
      removeEventListener('unhandledrejection', onRejection)
    }
  }, [])
}
