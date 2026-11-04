import { MailWarning, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { authClient } from '@/lib/auth-client'

const HIDE = 'frameloom:verify-banner-hidden'

/** Asks unverified users to confirm their address (needed for shares and invites sent to it). */
export function VerifyEmailBanner({ email }: { email: string }) {
  const [hidden, setHidden] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => setHidden(sessionStorage.getItem(HIDE) === '1'), [])
  if (hidden) return null
  return (
    <div
      role="region"
      aria-label="Confirm your email"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-primary/10 px-4 py-2 text-sm"
      data-testid="verify-email-banner"
    >
      <MailWarning className="size-4 shrink-0 text-primary-text" aria-hidden />
      <span className="min-w-0 flex-1">
        Confirm <strong className="font-medium">{email}</strong> with the link we emailed you, so people can share
        projects with you and invite you to workspaces.
      </span>
      <Button
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          const { error } = await authClient.sendVerificationEmail({ email, callbackURL: '/' })
          setBusy(false)
          if (error) toast.error(error.message ?? 'Could not send the email. Try again in a minute.')
          else toast.success(`Sent a new link to ${email}`)
        }}
      >
        Send it again
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Hide for now"
        onClick={() => {
          sessionStorage.setItem(HIDE, '1')
          setHidden(true)
        }}
      >
        <X />
      </Button>
    </div>
  )
}
