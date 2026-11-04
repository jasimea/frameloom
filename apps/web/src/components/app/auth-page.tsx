import { Link, useRouter } from '@tanstack/react-router'
import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient } from '@/lib/auth-client'
import { cn } from '@/lib/utils'
import { Logo } from './logo'

type Mode = 'sign-in' | 'sign-up'

function Banner() {
  return (
    <section className="relative hidden min-h-[420px] overflow-hidden rounded-2xl bg-[#0c0c0e] lg:block lg:flex-[1_1_560px]">
      <img
        src="/images/auth-banner.jpg"
        alt="A filmmaker holding an underwater camera in front of a waterfall"
        className="absolute inset-0 size-full object-cover object-[50%_30%]"
      />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(9,9,11,.55)_0%,rgba(9,9,11,0)_28%,rgba(9,9,11,0)_50%,rgba(9,9,11,.92)_100%)]" />
      <Logo className="absolute top-7 left-8 text-white" />
      <div className="absolute top-28 right-7 flex items-center gap-3 rounded-xl border border-white/10 bg-black/60 px-3.5 py-2.5 backdrop-blur-md">
        <span className="grid size-7 place-items-center rounded-lg bg-ai/15 text-ai">
          <Sparkles className="size-4" />
        </span>
        <span className="flex flex-col">
          <span className="text-sm font-medium text-white">Removed 14 silences</span>
          <span className="text-xs text-zinc-300">and added captions in 52 seconds</span>
        </span>
      </div>
      <div className="absolute top-[46%] left-8 rounded-lg border border-white/10 bg-black/60 px-3 py-2 text-lg font-extrabold text-white backdrop-blur-md">
        chasing <span className="rounded bg-yellow-400 px-1.5 text-zinc-950">WATERFALLS</span>
      </div>
      <div className="absolute right-8 bottom-8 left-8 flex flex-col gap-3">
        <h1 className="max-w-lg text-4xl font-semibold tracking-tight text-balance text-white">
          Edit video by talking to it
        </h1>
        <p className="max-w-lg text-zinc-300">
          Captions, cuts, shorts and translations, done by an assistant you can always undo.
        </p>
        <span className="text-xs text-zinc-400">Photo: “Filming The Wild”, Unsplash (CC0)</span>
      </div>
    </section>
  )
}

export function AuthPage({ mode, redirectTo }: { mode: Mode; redirectTo?: string }) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [agree, setAgree] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const isUp = mode === 'sign-up'

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (isUp && !agree) return setError('Please accept the Terms to continue.')
    setBusy(true)
    const res = isUp
      ? // The confirmation link brings people back where they were going (e.g. an invite).
        await authClient.signUp.email({
          name,
          email,
          password,
          callbackURL: redirectTo?.startsWith('/') ? redirectTo : '/',
        })
      : await authClient.signIn.email({ email, password })
    setBusy(false)
    if (res.error) {
      setError(res.error.message ?? 'Something went wrong. Try again.')
      return
    }
    // Two-step sign-in: the auth client takes over and opens the code page.
    if ((res.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) return
    await router.invalidate()
    await router.navigate({ to: redirectTo?.startsWith('/') ? redirectTo : '/' })
  }

  async function google() {
    await authClient.signIn.social({ provider: 'google', callbackURL: '/' })
  }

  const strength = Math.min(4, Math.floor(password.length / 3))

  return (
    <div className="flex min-h-dvh flex-wrap items-stretch gap-3 p-3">
      <Banner />
      <section className="flex flex-[1_1_420px] items-center justify-center px-4 py-10 lg:max-w-xl">
        <div className="flex w-full max-w-sm flex-col gap-6">
          <Logo className="lg:hidden" />
          <div className="grid h-9 grid-cols-2 rounded-lg border bg-muted p-[3px]" role="tablist" aria-label="Account">
            {(['sign-in', 'sign-up'] as const).map((m) => (
              <Link
                key={m}
                to={m === 'sign-in' ? '/sign-in' : '/sign-up'}
                role="tab"
                aria-selected={mode === m}
                className={cn(
                  'grid place-items-center rounded-md text-[13px] font-medium text-muted-foreground',
                  mode === m && 'bg-background text-foreground shadow-sm',
                )}
              >
                {m === 'sign-in' ? 'Sign in' : 'Create account'}
              </Link>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <h2 className="text-xl font-semibold tracking-tight">
              {isUp ? 'Start creating for free' : 'Welcome back'}
            </h2>
            <p className="text-sm text-muted-foreground">
              {isUp
                ? '10 AI minutes a month and on-device captions. No card needed.'
                : 'Sign in to pick up where you left off.'}
            </p>
          </div>

          <Button type="button" variant="outline" onClick={google}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#EA4335"
                d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.9-5.5 3.9-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.2.8 3.9 1.5l2.7-2.6C16.9 3.1 14.7 2 12 2 6.5 2 2 6.5 2 12s4.5 10 10 10c5.8 0 9.6-4.1 9.6-9.8 0-.7-.1-1.2-.2-1.7H12z"
              />
            </svg>
            Continue with Google
          </Button>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            or with email
            <span className="h-px flex-1 bg-border" />
          </div>

          <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
            {isUp && (
              <div className="grid gap-2">
                <Label htmlFor="name">Full name</Label>
                <Input id="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="email">{isUp ? 'Work email' : 'Email'}</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                {!isUp && (
                  <Link to="/forgot-password" className="text-sm text-muted-foreground hover:text-foreground">
                    Forgot password?
                  </Link>
                )}
              </div>
              <Input
                id="password"
                type="password"
                autoComplete={isUp ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              {isUp && (
                <>
                  <div className="flex gap-1" aria-hidden="true">
                    {[0, 1, 2, 3].map((i) => (
                      <span
                        key={i}
                        className={cn('h-1 flex-1 rounded-full bg-secondary', i < strength && 'bg-success')}
                      />
                    ))}
                  </div>
                  <span className="text-xs text-muted-foreground">At least 10 characters.</span>
                </>
              )}
            </div>
            {isUp && (
              <div className="flex items-start gap-2 text-sm">
                <Checkbox id="agree" checked={agree} onCheckedChange={(v) => setAgree(v === true)} className="mt-0.5" />
                <Label htmlFor="agree" className="font-normal">
                  I agree to the Terms and Privacy Policy
                </Label>
              </div>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" disabled={busy}>
              {busy ? 'Please wait…' : isUp ? 'Create account' : 'Sign in'}
            </Button>
          </form>
        </div>
      </section>
    </div>
  )
}
