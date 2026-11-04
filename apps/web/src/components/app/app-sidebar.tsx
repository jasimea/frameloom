import { useQuery } from '@tanstack/react-query'
import { Link, useRouter } from '@tanstack/react-router'
import { ChevronsUpDown, CircleHelp, LogOut, Menu, Moon, Plus, Search, Settings, Sun } from 'lucide-react'
import { useState } from 'react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { authClient } from '@/lib/auth-client'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { getAiOverview } from '@/server/ai-settings'
import type { AppSession } from '@/server/session'
import { ActivityButton } from './activity'
import { LogoMark } from './logo'
import { aiToolsNav, workspaceNav } from './nav'
import { NotificationBell } from './notifications'

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '?'
  )
}

const itemClass =
  'flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground'
const activeClass = 'bg-sidebar-accent font-medium text-foreground [&_svg]:text-foreground'

function GroupLabel({ children }: { children: React.ReactNode }) {
  return <div className="flex h-7 items-center px-2 text-xs font-medium text-muted-foreground">{children}</div>
}

function SidebarBody({ session, onNavigate }: { session: AppSession; onNavigate?: () => void }) {
  const router = useRouter()
  const { resolved, setMode } = useTheme()
  const { data: orgs } = authClient.useListOrganizations()

  async function switchWorkspace(id: string) {
    await authClient.organization.setActive({ organizationId: id })
    await router.invalidate()
  }

  async function signOut() {
    await authClient.signOut()
    await router.invalidate()
    await router.navigate({ to: '/sign-in' })
  }

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex h-12 items-center gap-2 rounded-lg px-2 text-left hover:bg-sidebar-accent"
            data-testid="workspace-switcher"
          >
            <span className="grid size-8 place-items-center rounded-lg bg-primary">
              <LogoMark className="size-5 [&_rect]:fill-transparent" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate text-sm font-medium">{session.workspace?.name ?? 'No workspace'}</span>
              <span className="truncate text-xs text-muted-foreground">Free plan</span>
            </span>
            <ChevronsUpDown className="size-4 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {orgs?.map((o) => (
            <DropdownMenuItem key={o.id} onSelect={() => switchWorkspace(o.id)}>
              <span className="truncate">{o.name}</span>
              {o.id === session.workspace?.id && <span className="ml-auto text-xs text-muted-foreground">Current</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="flex items-center gap-2">
        <button
          type="button"
          className="flex h-8 flex-1 items-center gap-2 rounded-md border border-input bg-background/40 px-2 text-sm text-muted-foreground"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">Search</span>
          <kbd className="rounded border border-border bg-muted px-1.5 font-mono text-[11px]">⌘K</kbd>
        </button>
        <NotificationBell />
        <ActivityButton />
        <Button size="icon-sm" asChild aria-label="New project">
          <Link to="/projects" search={{ new: true }} onClick={onNavigate}>
            <Plus />
          </Link>
        </Button>
      </div>

      <nav aria-label="Workspace" className="flex flex-col gap-0.5">
        <GroupLabel>Workspace</GroupLabel>
        {workspaceNav.map((n) => (
          <Link
            key={n.to}
            to={n.to}
            onClick={onNavigate}
            className={itemClass}
            activeProps={{ className: activeClass }}
            activeOptions={{ exact: n.to === '/' }}
          >
            <n.icon />
            <span className="truncate">{n.label}</span>
          </Link>
        ))}
      </nav>

      <nav aria-label="AI tools" className="flex flex-col gap-0.5">
        <GroupLabel>AI tools</GroupLabel>
        {aiToolsNav.map((n) => (
          <Link
            key={n.to}
            to={n.to}
            onClick={onNavigate}
            className={cn(itemClass, '[&_svg]:text-ai')}
            activeProps={{ className: activeClass }}
          >
            <n.icon />
            <span className="truncate">{n.label}</span>
            {n.isNew && (
              <span className="ml-auto rounded border border-ai/30 bg-ai/10 px-1.5 text-[10px] leading-4 font-medium text-ai-text">
                New
              </span>
            )}
          </Link>
        ))}
      </nav>

      <div className="mt-auto flex flex-col gap-2">
        <AiBudget onNavigate={onNavigate} />
        <Link to="/settings" onClick={onNavigate} className={itemClass} activeProps={{ className: activeClass }}>
          <Settings />
          Settings
        </Link>
        <Link to="/help" onClick={onNavigate} className={itemClass}>
          <CircleHelp />
          Help
        </Link>
        <Separator />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-11 items-center gap-2 rounded-lg px-2 text-left hover:bg-sidebar-accent"
              data-testid="user-menu"
            >
              <Avatar className="size-8">
                <AvatarFallback className="bg-sky-900 text-xs text-white">{initials(session.user.name)}</AvatarFallback>
              </Avatar>
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate text-sm font-medium">{session.user.name}</span>
                <span className="truncate text-xs text-muted-foreground">{session.user.email}</span>
              </span>
              <ChevronsUpDown className="size-4 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-60">
            <DropdownMenuItem onSelect={() => setMode(resolved === 'dark' ? 'light' : 'dark')}>
              {resolved === 'dark' ? <Sun /> : <Moon />}
              {resolved === 'dark' ? 'Light theme' : 'Dark theme'}
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/settings">
                <Settings />
                Settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={signOut} data-testid="sign-out">
              <LogOut />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

export function AppSidebar({ session }: { session: AppSession }) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 border-r border-sidebar-border bg-sidebar md:block">
      <SidebarBody session={session} />
    </aside>
  )
}

export function MobileTopBar({ session }: { session: AppSession }) {
  const [open, setOpen] = useState(false)
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/90 px-3 backdrop-blur md:hidden">
      <Button variant="ghost" size="icon" aria-label="Open menu" onClick={() => setOpen(true)}>
        <Menu />
      </Button>
      <LogoMark />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{session.workspace?.name}</span>
      <NotificationBell />
      <ActivityButton />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-72 bg-sidebar p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SidebarBody session={session} onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </header>
  )
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`

/** This month's AI spend against the workspace limit (same numbers as Settings → Usage). */
function AiBudget({ onNavigate }: { onNavigate?: () => void }) {
  const { data } = useQuery({ queryKey: ['ai-overview'], queryFn: () => getAiOverview(), staleTime: 60_000 })
  if (!data) return <div className="h-[34px]" />
  const spent = data.usage.costMicros / 10_000
  const limit = data.monthlyLimitCents
  const pct = limit > 0 ? Math.min(100, (spent / limit) * 100) : 100
  return (
    <Link
      to="/settings/usage"
      onClick={onNavigate}
      className="flex flex-col gap-2 rounded-lg px-2 py-1 hover:bg-sidebar-accent"
      data-testid="ai-budget"
    >
      <span className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">AI this month</span>
        <span className="font-mono tabular">
          {usd(spent)} / {usd(limit)}
        </span>
      </span>
      <Progress
        value={pct}
        aria-label={`AI spending this month: ${usd(spent)} of ${usd(limit)}`}
        className={cn('h-1', pct >= 90 ? '[&>div]:bg-destructive' : '[&>div]:bg-ai')}
      />
    </Link>
  )
}
