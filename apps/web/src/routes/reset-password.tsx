import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { LogoMark } from '@/components/app/logo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient } from '@/lib/auth-client'

export const Route = createFileRoute('/reset-password')({
  validateSearch: z.object({ token: z.string().optional(), error: z.string().optional() }),
  head: () => ({ meta: [{ title: 'Choose a new password · Frameloom' }] }),
  component: ResetPassword,
})

function ResetPassword() {
  const { token, error: linkError } = Route.useSearch()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!token || linkError)
    return (
      <main className="grid min-h-dvh place-items-center bg-background p-6">
        <div className="flex w-full max-w-sm flex-col gap-4 rounded-2xl border bg-card p-8" data-testid="reset-invalid">
          <LogoMark className="size-9" />
          <h1 className="text-xl font-semibold">This link doesn’t work any more</h1>
          <p className="text-sm text-muted-foreground">Reset links work once, for an hour. Ask for a new one.</p>
          <Button asChild>
            <Link to="/forgot-password">Send a new link</Link>
          </Button>
        </div>
      </main>
    )

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (password !== confirm) return setError('The two passwords don’t match.')
    setBusy(true)
    setError(null)
    const { error } = await authClient.resetPassword({ newPassword: password, token })
    setBusy(false)
    if (error) return setError(error.message ?? 'This link doesn’t work any more. Ask for a new one.')
    toast.success('Password changed. Sign in with your new password.')
    await navigate({ to: '/sign-in' })
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6">
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-5 rounded-2xl border bg-card p-8">
        <LogoMark className="size-9" />
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Choose a new password</h1>
          <p className="text-sm text-muted-foreground">At least 10 characters. You’ll be signed out everywhere else.</p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="new-password">New password</Label>
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="confirm-password">Type it again</Label>
          <Input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || password.length < 10 || !confirm}>
          {busy && <Loader2 className="animate-spin" />}
          Save new password
        </Button>
      </form>
    </main>
  )
}
