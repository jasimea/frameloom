import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { KeyRound, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { z } from 'zod'
import { LogoMark } from '@/components/app/logo'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient } from '@/lib/auth-client'

export const Route = createFileRoute('/two-factor')({
  validateSearch: z.object({ redirect: z.string().optional() }),
  head: () => ({ meta: [{ title: 'Two-step sign-in · Frameloom' }] }),
  component: TwoFactor,
})

function TwoFactor() {
  const { redirect } = Route.useSearch()
  const router = useRouter()
  const [backup, setBackup] = useState(false)
  const [code, setCode] = useState('')
  const [trust, setTrust] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const res = backup
      ? await authClient.twoFactor.verifyBackupCode({ code: code.trim(), trustDevice: trust })
      : await authClient.twoFactor.verifyTotp({ code, trustDevice: trust })
    setBusy(false)
    if (res.error) return setError(res.error.message ?? 'That code didn’t work')
    await router.invalidate()
    await router.navigate({ to: redirect?.startsWith('/') ? redirect : '/' })
  }
  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6">
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-5 rounded-2xl border bg-card p-8">
        <LogoMark className="size-9" />
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Two-step sign-in</h1>
          <p className="text-sm text-muted-foreground">
            {backup ? 'Enter one of your backup codes.' : 'Enter the 6-digit code from your authenticator app.'}
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="code">{backup ? 'Backup code' : 'Code'}</Label>
          <Input
            id="code"
            autoFocus
            autoComplete="one-time-code"
            inputMode={backup ? 'text' : 'numeric'}
            value={code}
            onChange={(e) => setCode(backup ? e.target.value : e.target.value.replace(/\D/g, '').slice(0, 6))}
            className="font-mono tracking-widest"
          />
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Checkbox id="trust" checked={trust} onCheckedChange={(v) => setTrust(v === true)} />
          <Label htmlFor="trust" className="font-normal">
            Trust this device for 30 days
          </Label>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || (!backup && code.length !== 6) || (backup && !code.trim())}>
          {busy && <Loader2 className="animate-spin" />}
          Verify
        </Button>
        <button
          type="button"
          className="flex items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground"
          onClick={() => {
            setBackup(!backup)
            setCode('')
          }}
        >
          <KeyRound className="size-3.5" />
          {backup ? 'Use the authenticator app instead' : 'Use a backup code'}
        </button>
        <Link to="/sign-in" className="text-sm text-muted-foreground hover:text-foreground">
          Back to sign in
        </Link>
      </form>
    </main>
  )
}
