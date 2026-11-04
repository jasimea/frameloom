import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { Check, Copy, KeyRound, Laptop, Loader2, ShieldCheck, Smartphone } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient } from '@/lib/auth-client'
import { copyText } from '@/lib/clipboard'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/security')({ component: Security })

function Security() {
  return (
    <>
      <SettingsHeader title="Security" description="Your password, two-step sign-in and where you're signed in." />
      <PasswordCard />
      <TwoFactorCard />
      <SessionsCard />
    </>
  )
}

function PasswordCard() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    const { error } = await authClient.changePassword({
      currentPassword: current,
      newPassword: next,
      revokeOtherSessions: true,
    })
    setBusy(false)
    if (error) return toast.error(error.message ?? 'Could not change your password')
    toast.success('Password changed. Other devices were signed out.')
    setCurrent('')
    setNext('')
  }
  return (
    <Card>
      <form onSubmit={save}>
        <CardHeader>
          <CardTitle>Password</CardTitle>
          <CardDescription>At least 10 characters. Changing it signs out your other devices.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="current-password">Current password</Label>
            <Input
              id="current-password"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="new-password">New password</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              minLength={10}
              value={next}
              onChange={(e) => setNext(e.target.value)}
              required
            />
          </div>
        </CardContent>
        <CardFooter className="justify-end pt-6">
          <Button type="submit" disabled={busy || !current || next.length < 10}>
            Change password
          </Button>
        </CardFooter>
      </form>
    </Card>
  )
}

function TwoFactorCard() {
  const router = useRouter()
  const { data: me, refetch } = useQuery({
    queryKey: ['me-2fa'],
    queryFn: async () => (await authClient.getSession()).data?.user as { twoFactorEnabled?: boolean } | undefined,
  })
  const enabled = !!me?.twoFactorEnabled
  const [password, setPassword] = useState('')
  const [setup, setSetup] = useState<null | { uri: string; qr: string; secret: string; backupCodes: string[] }>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  async function start(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    const { data, error } = await authClient.twoFactor.enable({ password })
    setBusy(false)
    if (error || !data) return toast.error(error?.message ?? 'Could not start two-step sign-in')
    if (data.method !== 'totp') return toast.error('Authenticator-app codes are not available on this server')
    const qr = await QRCode.toDataURL(data.totpURI, { margin: 1, width: 200 })
    setSetup({
      uri: data.totpURI,
      qr,
      secret: new URL(data.totpURI).searchParams.get('secret') ?? '',
      backupCodes: data.backupCodes,
    })
    setPassword('')
  }
  async function verify(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    const { error } = await authClient.twoFactor.verifyTotp({ code })
    setBusy(false)
    if (error) return toast.error(error.message ?? 'That code didn’t work. Check the time on your phone.')
    toast.success('Two-step sign-in is on')
    setSetup(null)
    setCode('')
    await refetch()
    await router.invalidate()
  }
  async function disable(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    const { error } = await authClient.twoFactor.disable({ password })
    setBusy(false)
    if (error) return toast.error(error.message ?? 'Could not turn it off')
    toast.success('Two-step sign-in is off')
    setPassword('')
    await refetch()
  }

  return (
    <Card data-testid="two-factor-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Two-step sign-in
          {enabled && (
            <Badge variant="success" data-testid="two-factor-on">
              <ShieldCheck />
              On
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          After your password, enter a 6-digit code from an authenticator app (1Password, Google Authenticator, Authy…).
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-6">
        {setup ? (
          <div className="grid gap-6 md:grid-cols-[200px_1fr]">
            <img
              src={setup.qr}
              alt="QR code for your authenticator app"
              className="size-[200px] rounded-lg bg-white p-1"
            />
            <div className="flex flex-col gap-4">
              <ol className="flex list-decimal flex-col gap-1 pl-4 text-sm">
                <li>Scan the code with your authenticator app.</li>
                <li>Save the backup codes somewhere safe.</li>
                <li>Enter the 6-digit code the app shows.</li>
              </ol>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Can’t scan? Enter this key:</span>
                <code className="rounded bg-muted px-2 py-1 font-mono text-sm break-all" data-testid="totp-secret">
                  {setup.secret}
                </code>
              </div>
              <div className="flex flex-col gap-2">
                <span className="text-xs text-muted-foreground">Backup codes (each works once):</span>
                <div className="grid grid-cols-2 gap-1 font-mono text-sm sm:grid-cols-5" data-testid="backup-codes">
                  {setup.backupCodes.map((c) => (
                    <span key={c} className="rounded bg-muted px-2 py-0.5 text-center">
                      {c}
                    </span>
                  ))}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={async () => {
                    if (!(await copyText(setup.backupCodes.join('\n')))) return
                    setCopied(true)
                  }}
                >
                  {copied ? <Check /> : <Copy />}
                  Copy backup codes
                </Button>
              </div>
              <form onSubmit={verify} className="flex gap-2">
                <Input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  aria-label="6-digit code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-32 font-mono tracking-widest"
                />
                <Button type="submit" disabled={busy || code.length !== 6} data-testid="verify-2fa">
                  {busy && <Loader2 className="animate-spin" />}
                  Turn on
                </Button>
              </form>
            </div>
          </div>
        ) : (
          <form onSubmit={enabled ? disable : start} className="flex flex-wrap items-end gap-2">
            <div className="grid gap-2">
              <Label htmlFor="twofa-password">Confirm with your password</Label>
              <Input
                id="twofa-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-64"
              />
            </div>
            <Button
              type="submit"
              variant={enabled ? 'outline' : 'default'}
              disabled={busy || !password}
              data-testid="toggle-2fa"
            >
              <KeyRound />
              {enabled ? 'Turn off' : 'Set up two-step sign-in'}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  )
}

type SessionRow = {
  id: string
  token: string
  userAgent?: string | null
  ipAddress?: string | null
  createdAt: Date
  updatedAt: Date
}

function device(ua: string | null | undefined) {
  if (!ua) return { label: 'Unknown device', mobile: false }
  const mobile = /iphone|android|mobile/i.test(ua)
  const browser = /edg/i.test(ua)
    ? 'Edge'
    : /chrome/i.test(ua)
      ? 'Chrome'
      : /firefox/i.test(ua)
        ? 'Firefox'
        : /safari/i.test(ua)
          ? 'Safari'
          : 'Browser'
  const os = /mac os/i.test(ua)
    ? 'macOS'
    : /windows/i.test(ua)
      ? 'Windows'
      : /iphone|ipad/i.test(ua)
        ? 'iOS'
        : /android/i.test(ua)
          ? 'Android'
          : /linux/i.test(ua)
            ? 'Linux'
            : ''
  return { label: `${browser}${os ? ` on ${os}` : ''}`, mobile }
}

function SessionsCard() {
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: ['sessions'],
    queryFn: async () => {
      const [list, current] = await Promise.all([authClient.listSessions(), authClient.getSession()])
      return { sessions: (list.data ?? []) as SessionRow[], current: current.data?.session.token }
    },
  })
  const [now, setNow] = useState(0)
  useEffect(() => setNow(Date.now()), [])
  const refresh = () => qc.invalidateQueries({ queryKey: ['sessions'] })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Where you’re signed in</CardTitle>
        <CardDescription>Sign out of devices you don’t recognise.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col pt-6" data-testid="sessions">
        {data?.sessions.map((s) => {
          const d = device(s.userAgent)
          const Icon = d.mobile ? Smartphone : Laptop
          const current = s.token === data.current
          return (
            <div key={s.id} className="flex items-center gap-3 border-b py-3 last:border-b-0" data-testid="session-row">
              <Icon className="size-5 text-muted-foreground" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium">
                  {d.label} {current && <Badge variant="secondary">This device</Badge>}
                </span>
                <span className="text-xs text-muted-foreground">
                  {s.ipAddress ?? 'Unknown location'} · active{' '}
                  {now ? `${Math.max(0, Math.round((now - new Date(s.updatedAt).getTime()) / 60_000))} min ago` : ''}
                </span>
              </div>
              {!current && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    await authClient.revokeSession({ token: s.token })
                    toast.success('Signed out of that device')
                    await refresh()
                  }}
                >
                  Sign out
                </Button>
              )}
            </div>
          )
        })}
      </CardContent>
      {(data?.sessions.length ?? 0) > 1 && (
        <CardFooter className="justify-end pt-6">
          <Button
            variant="outline"
            data-testid="revoke-others"
            onClick={async () => {
              await authClient.revokeOtherSessions()
              toast.success('Signed out everywhere else')
              await refresh()
            }}
          >
            Sign out of all other devices
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}
