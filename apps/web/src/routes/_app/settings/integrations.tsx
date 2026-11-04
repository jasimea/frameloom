import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { Check, Copy, Send, Trash2, Webhook } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { copyText } from '@/lib/clipboard'
import { atLeast } from '@/lib/roles'
import { createWebhook, deleteWebhook, getIntegrations, listWebhooks, testWebhooks } from '@/server/integrations'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/integrations')({ component: Integrations })

function Integrations() {
  const { session } = Route.useRouteContext()
  const { data } = useQuery({ queryKey: ['integrations'], queryFn: () => getIntegrations() })
  const admin = atLeast(session.workspace?.role, 'admin')
  const services = [
    {
      name: 'YouTube',
      text: 'Publish exports straight to your channel.',
      ready: data?.google,
      needs: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET',
    },
    {
      name: 'Google Drive',
      text: 'Import footage from Drive and save exports back.',
      ready: data?.google,
      needs: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET',
    },
    { name: 'ElevenLabs', text: 'AI voiceover and dubbing.', ready: data?.voice, needs: 'ELEVENLABS_API_KEY' },
    {
      name: 'Email (Resend)',
      text: 'Invite and notification emails.',
      ready: data?.email,
      needs: 'RESEND_API_KEY and EMAIL_FROM',
    },
    { name: 'Stripe', text: 'Plans and billing.', ready: data?.stripe, needs: 'STRIPE_SECRET_KEY and price ids' },
  ]
  return (
    <>
      <SettingsHeader title="Integrations" description="Connected services and webhooks." />
      <div className="grid gap-3 sm:grid-cols-2" data-testid="services">
        {services.map((s) => (
          <Card key={s.name}>
            <CardContent className="flex flex-col gap-2">
              <span className="flex items-center gap-2 font-medium">
                {s.name}
                {s.ready ? <Badge variant="success">Available</Badge> : <Badge variant="outline">Not set up</Badge>}
              </span>
              <span className="text-sm text-muted-foreground">{s.text}</span>
              {!s.ready && <span className="text-xs text-muted-foreground">Server needs {s.needs}.</span>}
              {s.ready && (s.name === 'YouTube' || s.name === 'Google Drive') && (
                <span className="text-xs text-muted-foreground">
                  Account connection arrives with publishing in a later update.
                </span>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
      {admin ? <Webhooks /> : <p className="text-sm text-muted-foreground">Admins manage webhooks.</p>}
    </>
  )
}

function Webhooks() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['webhooks'], queryFn: () => listWebhooks() })
  const [url, setUrl] = useState('')
  const [events, setEvents] = useState<string[]>(['comment.created'])
  const [secret, setSecret] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const refresh = () => qc.invalidateQueries({ queryKey: ['webhooks'] })
  const add = useMutation({
    mutationFn: () => createWebhook({ data: { url, events: events as never } }),
    onSuccess: (r) => {
      setSecret(r.secret)
      setUrl('')
      void refresh()
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not add the webhook'),
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Webhook className="size-4" />
          Webhooks
        </CardTitle>
        <CardDescription>
          We POST JSON to your URL. Verify the <code>x-frameloom-signature</code> header (t=…,v1=HMAC-SHA256 of
          “t.body”) with the signing secret.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 pt-6">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (url && events.length) add.mutate()
          }}
        >
          <Input
            type="url"
            required
            placeholder="https://example.com/hooks/frameloom"
            aria-label="Webhook URL"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <div className="flex flex-wrap gap-4">
            {data?.events.map((ev) => (
              <div key={ev} className="flex items-center gap-2 text-sm">
                <Checkbox
                  id={`ev-${ev}`}
                  checked={events.includes(ev)}
                  onCheckedChange={(v) => setEvents((x) => (v === true ? [...x, ev] : x.filter((y) => y !== ev)))}
                />
                <label htmlFor={`ev-${ev}`}>
                  <code className="text-xs">{ev}</code>
                </label>
              </div>
            ))}
          </div>
          <Button
            type="submit"
            className="self-start"
            disabled={add.isPending || !events.length}
            data-testid="add-webhook"
          >
            Add webhook
          </Button>
        </form>
        {secret && (
          <div
            className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
            data-testid="webhook-secret"
          >
            <span className="text-xs text-muted-foreground">Signing secret (shown once):</span>
            <code className="min-w-0 flex-1 truncate font-mono text-xs">{secret}</code>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                if (!(await copyText(secret))) return
                setCopied(true)
              }}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </div>
        )}
        {data?.hooks.map((h) => (
          <div key={h.id} className="flex flex-wrap items-center gap-3 border-t pt-3 text-sm" data-testid="webhook-row">
            <span className="min-w-0 flex-1 truncate font-mono text-xs">{h.url}</span>
            <span className="text-xs text-muted-foreground">{h.events.join(', ')}</span>
            {h.lastStatus !== null && (
              <Badge
                variant={h.lastStatus >= 200 && h.lastStatus < 300 ? 'success' : 'destructive'}
                data-testid="webhook-status"
              >
                {h.lastStatus || 'failed'}
              </Badge>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete webhook ${h.url}`}
              onClick={() => deleteWebhook({ data: { id: h.id } }).then(() => refresh())}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
        {!!data?.hooks.length && (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            data-testid="test-webhooks"
            onClick={async () => {
              const r = await testWebhooks()
              toast.success(`Sent a test event to ${r.sent} webhook${r.sent === 1 ? '' : 's'}`)
              void refresh()
            }}
          >
            <Send />
            Send test event
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
