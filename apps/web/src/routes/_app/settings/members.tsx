import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { Check, Copy, LogOut, MailPlus, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { initials } from '@/components/app/app-sidebar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { copyText } from '@/lib/clipboard'
import { atLeast, ROLE_HINT, ROLE_LABEL, ROLES, type Role } from '@/lib/roles'
import { inviteMember, listTeam, removeMember, revokeInvite, updateMemberRole } from '@/server/team'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/members')({ component: Members })

function RoleSelect(props: {
  value: Role
  onChange: (r: Role) => void
  canOwner: boolean
  label: string
  disabled?: boolean
}) {
  return (
    <Select value={props.value} onValueChange={(v) => props.onChange(v as Role)} disabled={props.disabled}>
      <SelectTrigger size="sm" className="w-32" aria-label={props.label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ROLES.filter((r) => r !== 'owner' || props.canOwner).map((r) => (
          <SelectItem key={r} value={r} title={ROLE_HINT[r]}>
            {ROLE_LABEL[r]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={async () => {
        if (!(await copyText(link))) return
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? 'Copied' : 'Copy invite link'}
    </Button>
  )
}

function Members() {
  const qc = useQueryClient()
  const router = useRouter()
  const { data } = useQuery({ queryKey: ['team'], queryFn: () => listTeam() })
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('editor')
  const [lastLink, setLastLink] = useState<string | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: ['team'] })
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : 'Something went wrong')
  const invite = useMutation({
    mutationFn: () => inviteMember({ data: { email, role } }),
    onSuccess: (r) => {
      toast.success(r.emailed ? `Invite sent to ${email}` : `Invite created. Share the link with ${email}.`)
      setLastLink(r.link)
      setEmail('')
      void refresh()
    },
    onError: fail,
  })
  if (!data) return <SettingsHeader title="Members" />
  const admin = atLeast(data.you, 'admin')
  const owner = data.you === 'owner'
  const full = data.seats.used >= data.seats.limit

  return (
    <>
      <SettingsHeader title="Members" description={`People in ${data.workspace.name} and what they can do.`} />
      <Card>
        <CardContent className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-sm">
            <span>
              {data.seats.used} of {data.seats.limit} seats used
            </span>
            {full && (
              <Link to="/settings/billing" className="text-primary-text underline underline-offset-2">
                Upgrade for more seats
              </Link>
            )}
          </div>
          <Progress aria-label="Seats used" value={(data.seats.used / data.seats.limit) * 100} className="h-1.5" />
        </CardContent>
      </Card>

      {admin && (
        <Card>
          <CardHeader>
            <CardTitle>Invite people</CardTitle>
            <CardDescription>They get a link to join. Invites expire after 7 days.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 pt-6">
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (email.trim()) invite.mutate()
              }}
            >
              <Input
                type="email"
                required
                placeholder="name@company.com"
                aria-label="Email to invite"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-w-56 flex-1"
              />
              <RoleSelect value={role} onChange={setRole} canOwner={owner} label="Role for invite" />
              <Button type="submit" disabled={invite.isPending || full} data-testid="send-invite">
                <MailPlus />
                Invite
              </Button>
            </form>
            <p className="text-xs text-muted-foreground">
              {ROLES.map((r) => `${ROLE_LABEL[r]}: ${ROLE_HINT[r].toLowerCase()}`).join(' · ')}
            </p>
            {lastLink && (
              <div
                className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
                data-testid="invite-link"
              >
                <code className="min-w-0 flex-1 truncate font-mono text-xs">{lastLink}</code>
                <CopyLink link={lastLink} />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="flex flex-col" data-testid="member-list">
          {data.members.map((m) => (
            <div
              key={m.id}
              className="flex flex-wrap items-center gap-3 border-b py-3 last:border-b-0"
              data-testid="member-row"
            >
              <span className="grid size-9 place-items-center rounded-full bg-muted text-xs font-medium">
                {initials(m.name)}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">
                  {m.name} {m.you && <Badge variant="secondary">You</Badge>}
                </span>
                <span className="truncate text-xs text-muted-foreground">{m.email}</span>
              </span>
              {admin && !m.you && (m.role !== 'owner' || owner) ? (
                <RoleSelect
                  value={m.role}
                  canOwner={owner}
                  label={`Role for ${m.email}`}
                  onChange={(r) =>
                    updateMemberRole({ data: { memberId: m.id, role: r } })
                      .then(() => {
                        toast.success(`${m.name} is now ${ROLE_LABEL[r]}`)
                        void refresh()
                      })
                      .catch(fail)
                  }
                />
              ) : (
                <Badge variant="outline">{ROLE_LABEL[m.role]}</Badge>
              )}
              {m.you ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    removeMember({ data: { memberId: m.id } })
                      .then(async () => {
                        toast.success(`You left ${data.workspace.name}`)
                        await router.invalidate()
                        await router.navigate({ to: '/' })
                      })
                      .catch(fail)
                  }
                >
                  <LogOut />
                  Leave
                </Button>
              ) : (
                admin &&
                (m.role !== 'owner' || owner) && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${m.email}`}
                    onClick={() =>
                      removeMember({ data: { memberId: m.id } })
                        .then(() => {
                          toast.success(`Removed ${m.name}`)
                          void refresh()
                        })
                        .catch(fail)
                    }
                  >
                    <X />
                  </Button>
                )
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      {data.invites.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Pending invites</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col pt-6" data-testid="invite-list">
            {data.invites.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center gap-3 border-b py-2 last:border-b-0">
                <span className="min-w-0 flex-1 truncate text-sm">{i.email}</span>
                <Badge variant="outline">{ROLE_LABEL[i.role]}</Badge>
                <CopyLink link={i.link} />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Cancel invite for ${i.email}`}
                  onClick={() =>
                    revokeInvite({ data: { id: i.id } })
                      .then(() => refresh())
                      .catch(fail)
                  }
                >
                  <X />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </>
  )
}
