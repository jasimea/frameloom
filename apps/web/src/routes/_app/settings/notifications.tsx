import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { Card, CardContent } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { getNotificationPrefs, setNotificationPref } from '@/server/account'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/notifications')({ component: Notifications })

function Notifications() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['notification-prefs'], queryFn: () => getNotificationPrefs() })
  const save = useMutation({
    mutationFn: (v: { event: string; inApp: boolean; email: boolean }) => setNotificationPref({ data: v as never }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notification-prefs'] }),
  })
  return (
    <>
      <SettingsHeader title="Notifications" description="Choose what reaches you, and where." />
      <Card>
        <CardContent className="flex flex-col">
          <div className="grid grid-cols-[1fr_72px_72px] items-center gap-2 border-b pb-2 text-xs font-medium text-muted-foreground">
            <span>Event</span>
            <span className="text-center">In app</span>
            <span className="text-center">Email</span>
          </div>
          {data?.prefs.map((p) => (
            <div
              key={p.event}
              className="grid grid-cols-[1fr_72px_72px] items-center gap-2 border-b py-3 last:border-b-0"
            >
              <span className="text-sm">{p.label}</span>
              <span className="flex justify-center">
                <Switch
                  checked={p.inApp}
                  aria-label={`${p.label} in app`}
                  onCheckedChange={(inApp) => save.mutate({ event: p.event, inApp, email: p.email })}
                />
              </span>
              <span className="flex justify-center">
                <Switch
                  checked={p.email && data.emailAvailable}
                  disabled={!data.emailAvailable}
                  aria-label={`${p.label} by email`}
                  onCheckedChange={(email) => save.mutate({ event: p.event, inApp: p.inApp, email })}
                />
              </span>
            </div>
          ))}
          {data && !data.emailAvailable && (
            <p className="pt-3 text-xs text-muted-foreground">
              Email delivery isn’t set up on this server yet (RESEND_API_KEY and EMAIL_FROM).
            </p>
          )}
        </CardContent>
      </Card>
    </>
  )
}
