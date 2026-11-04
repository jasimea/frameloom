import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { Loader2, Users } from 'lucide-react'
import { useState } from 'react'
import { LogoMark } from '@/components/app/logo'
import { Button } from '@/components/ui/button'
import { authClient } from '@/lib/auth-client'
import { ROLE_HINT, ROLE_LABEL } from '@/lib/roles'
import { acceptInvite, getInvite } from '@/server/team'

export const Route = createFileRoute('/invite/$id')({
  loader: ({ params }) => getInvite({ data: { id: params.id } }),
  head: () => ({ meta: [{ title: 'Join a workspace · Frameloom' }] }),
  errorComponent: ({ error }) => (
    <Shell>
      <h1 className="text-xl font-semibold">Invite not found</h1>
      <p className="text-sm text-muted-foreground">
        {error instanceof Error ? error.message : 'This link is not valid.'}
      </p>
      <Button asChild>
        <Link to="/">Go to Frameloom</Link>
      </Button>
    </Shell>
  ),
  component: Invite,
})

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6">
      <div className="flex w-full max-w-md flex-col gap-5 rounded-2xl border bg-card p-8">
        <LogoMark className="size-9" />
        {children}
      </div>
    </main>
  )
}

function Invite() {
  const invite = Route.useLoaderData()
  const { id } = Route.useParams()
  const { session } = Route.useRouteContext()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const here = `/invite/${id}`
  const [sent, setSent] = useState(false)
  const sameEmail = !!session && session.user.email.toLowerCase() === invite.email.toLowerCase()
  async function accept() {
    setBusy(true)
    setError(null)
    try {
      const r = await acceptInvite({ data: { id } })
      await authClient.organization.setActive({ organizationId: r.workspaceId })
      await router.invalidate()
      await router.navigate({ to: '/' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not accept the invite')
      setBusy(false)
    }
  }
  return (
    <Shell>
      <span className="grid size-12 place-items-center rounded-xl bg-primary/10 text-primary">
        <Users className="size-6" />
      </span>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Join {invite.workspace}</h1>
        <p className="text-sm text-muted-foreground">
          {invite.inviter} invited <b className="text-foreground">{invite.email}</b> as {ROLE_LABEL[invite.role]} (
          {ROLE_HINT[invite.role].toLowerCase()}).
        </p>
      </div>
      {invite.state !== 'open' ? (
        <p className="text-sm text-destructive" role="alert">
          {invite.state === 'expired'
            ? 'This invite has expired. Ask for a new one.'
            : 'This invite was already used or canceled.'}
        </p>
      ) : session ? (
        <>
          {!sameEmail && (
            <p className="text-sm text-muted-foreground">
              You’re signed in as {session.user.email}. Sign in with {invite.email} to accept.
            </p>
          )}
          {sameEmail && !session.user.emailVerified && (
            <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-sm" data-testid="invite-verify">
              <p>
                First confirm <b>{session.user.email}</b> with the link we emailed you. It brings you back here.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                onClick={async () => {
                  const { error } = await authClient.sendVerificationEmail({
                    email: session.user.email,
                    callbackURL: here,
                  })
                  if (error) setError(error.message ?? 'Could not send the email')
                  else setSent(true)
                }}
              >
                {sent ? 'Sent. Check your email' : 'Send the link again'}
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button
            onClick={accept}
            disabled={busy || (sameEmail && !session.user.emailVerified)}
            data-testid="accept-invite"
          >
            {busy && <Loader2 className="animate-spin" />}
            Accept and join
          </Button>
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <Button asChild data-testid="invite-sign-up">
            <Link to="/sign-up" search={{ redirect: here }}>
              Create an account to join
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link to="/sign-in" search={{ redirect: here }}>
              I already have an account
            </Link>
          </Button>
        </div>
      )}
    </Shell>
  )
}
