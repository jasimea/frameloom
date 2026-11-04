import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Bell, MessageSquare, Share2, UserPlus, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { timeAgo } from '@/features/projects/project-card'
import { cn } from '@/lib/utils'
import { listNotifications, markNotificationsRead } from '@/server/account'

const ICON = { comment: MessageSquare, share: Share2, invite: UserPlus, member: Users } as const

/** In-app notifications: comments, shares, invites, new members. */
export function NotificationBell() {
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => listNotifications(),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  })
  const unread = data?.unread ?? 0
  const readAll = async () => {
    await markNotificationsRead({ data: {} })
    await qc.invalidateQueries({ queryKey: ['notifications'] })
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={unread ? `Notifications: ${unread} unread` : 'Notifications'}
          className="relative"
          data-testid="notifications-button"
        >
          <Bell />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] leading-4 font-semibold text-primary-foreground">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80 p-0" data-testid="notifications-panel">
        <div className="flex h-10 items-center justify-between border-b px-3">
          <span className="text-sm font-medium">Notifications</span>
          {unread > 0 && (
            <Button variant="ghost" size="xs" onClick={readAll}>
              Mark all read
            </Button>
          )}
        </div>
        {data?.items.length ? (
          <div className="max-h-96 divide-y overflow-y-auto">
            {data.items.map((n) => {
              const Icon = ICON[n.kind as keyof typeof ICON] ?? Bell
              const body = (
                <span key={n.id} className="flex gap-2.5 px-3 py-3 text-left">
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={cn('text-sm', !n.read && 'font-medium')}>{n.title}</span>
                    {n.body && <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span>}
                    <span className="text-xs text-muted-foreground">{timeAgo(n.createdAt)}</span>
                  </span>
                  {!n.read && (
                    <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary">
                      <span className="sr-only">Unread</span>
                    </span>
                  )}
                </span>
              )
              return n.href ? (
                <Link
                  key={n.id}
                  to={n.href}
                  className="block hover:bg-accent"
                  data-testid="notification"
                  onClick={() =>
                    markNotificationsRead({ data: { ids: [n.id] } }).then(() =>
                      qc.invalidateQueries({ queryKey: ['notifications'] }),
                    )
                  }
                >
                  {body}
                </Link>
              ) : (
                <div key={n.id} data-testid="notification">
                  {body}
                </div>
              )
            })}
          </div>
        ) : (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">You’re all caught up.</p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
