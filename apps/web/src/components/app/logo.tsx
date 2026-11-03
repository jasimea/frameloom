import { cn } from '@/lib/utils'

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 26 26" aria-hidden="true" className={cn('size-7 shrink-0', className)}>
      <rect x="1" y="1" width="24" height="24" rx="7" fill="#f97316" />
      <path d="M8 7v12M13 7v12M18 7v12M5 10.5h16M5 15.5h16" stroke="#0c0a09" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <LogoMark />
      <span className="text-base font-semibold tracking-tight">Frameloom</span>
    </span>
  )
}
