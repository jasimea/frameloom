import { createFileRoute, Link, Outlet } from '@tanstack/react-router'
import {
  Bell,
  Bot,
  Building2,
  CreditCard,
  Gauge,
  HardDrive,
  Lock,
  Palette,
  Plug,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react'
import { Page, PageHeader } from '@/components/app/page'
import { cn } from '@/lib/utils'

export const Route = createFileRoute('/_app/settings')({
  head: () => ({ meta: [{ title: 'Settings · Frameloom' }] }),
  component: SettingsLayout,
})

const GROUPS = [
  {
    label: 'Account',
    items: [
      { to: '/settings/profile', label: 'Profile', icon: User },
      { to: '/settings/appearance', label: 'Appearance', icon: Palette },
      { to: '/settings/notifications', label: 'Notifications', icon: Bell },
      { to: '/settings/security', label: 'Security', icon: ShieldCheck },
      { to: '/settings/privacy', label: 'Privacy & data', icon: Lock },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { to: '/settings/workspace', label: 'General', icon: Building2 },
      { to: '/settings/members', label: 'Members', icon: Users },
      { to: '/settings/billing', label: 'Plan & billing', icon: CreditCard },
      { to: '/settings/usage', label: 'Usage', icon: Gauge },
      { to: '/settings/storage', label: 'Storage', icon: HardDrive },
      { to: '/settings/ai', label: 'AI and models', icon: Bot },
      { to: '/settings/integrations', label: 'Integrations', icon: Plug },
    ],
  },
] as const

function SettingsLayout() {
  return (
    <Page className="max-w-6xl">
      <PageHeader title="Settings" />
      <div className="grid gap-8 md:grid-cols-[200px_1fr]">
        <nav aria-label="Settings" className="flex gap-6 overflow-x-auto md:flex-col md:gap-5">
          {GROUPS.map((g) => (
            <div key={g.label} className="flex shrink-0 gap-1 md:flex-col">
              <span className="hidden px-2 pb-1 text-xs font-medium text-muted-foreground md:block">{g.label}</span>
              {g.items.map((i) => (
                <Link
                  key={i.to}
                  to={i.to}
                  className={cn(
                    'flex h-8 items-center gap-2 rounded-md px-2 text-sm whitespace-nowrap text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4',
                  )}
                  activeProps={{ className: 'bg-accent font-medium text-foreground' }}
                >
                  <i.icon />
                  {i.label}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="flex min-w-0 flex-col gap-6">
          <Outlet />
        </div>
      </div>
    </Page>
  )
}

/** Title + description at the top of each settings page. */
export function SettingsHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-xl font-semibold">{title}</h2>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
    </div>
  )
}
