import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { Check, ExternalLink, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { PLAN_IDS, PLANS } from '@/lib/plans'
import { cn } from '@/lib/utils'
import { getBilling, openBillingPortal, startCheckout } from '@/server/billing'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/billing')({
  validateSearch: z.object({ checkout: z.enum(['success', 'cancel']).optional() }),
  component: Billing,
})

function Billing() {
  const search = Route.useSearch()
  const { data } = useQuery({ queryKey: ['billing'], queryFn: () => getBilling() })
  const [busy, setBusy] = useState<string | null>(null)
  const go = async (key: string, fn: () => Promise<{ url: string }>) => {
    setBusy(key)
    try {
      location.assign((await fn()).url)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not open billing')
      setBusy(null)
    }
  }
  return (
    <>
      <SettingsHeader title="Plan & billing" description="Change plan, payment method and invoices." />
      {search.checkout === 'success' && (
        <p className="rounded-lg border border-success/40 bg-success/5 px-4 py-3 text-sm">
          Thanks! Your plan updates as soon as Stripe confirms the payment (usually a few seconds).
        </p>
      )}
      {data && !data.stripe && (
        <p className="rounded-lg border px-4 py-3 text-sm text-muted-foreground" data-testid="billing-not-configured">
          Billing isn’t connected on this server yet. Add STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_PRO and
          STRIPE_PRICE_TEAM to turn on upgrades.
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-3" data-testid="plans">
        {PLAN_IDS.map((id) => {
          const p = PLANS[id]
          const current = data?.plan === id
          return (
            <Card key={id} className={cn(current && 'border-primary/60')} data-testid={`plan-${id}`}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  {p.name}
                  {current && <Badge variant="default">Current</Badge>}
                </CardTitle>
                <CardDescription>{p.blurb}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 pt-6">
                <span className="text-3xl font-semibold">
                  ${p.price}
                  <span className="text-sm font-normal text-muted-foreground"> / month</span>
                </span>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-success" />
                      {f}
                    </li>
                  ))}
                </ul>
              </CardContent>
              <CardFooter className="pt-6">
                {current ? (
                  <span className="text-sm text-muted-foreground">
                    {data?.renewsAt ? `Renews ${new Date(data.renewsAt).toLocaleDateString()}` : 'Your plan'}
                  </span>
                ) : id === 'free' ? (
                  <span className="text-sm text-muted-foreground">Downgrade from the billing portal</span>
                ) : (
                  <Button
                    className="w-full"
                    disabled={!data?.stripe || !data.canManage || busy !== null}
                    onClick={() => go(id, () => startCheckout({ data: { plan: id } }))}
                  >
                    {busy === id && <Loader2 className="animate-spin" />}
                    Upgrade to {p.name}
                  </Button>
                )}
              </CardFooter>
            </Card>
          )
        })}
      </div>
      {data && !data.canManage && <p className="text-sm text-muted-foreground">Only owners can change the plan.</p>}
      {data?.hasCustomer && data.canManage && data.stripe && (
        <Button
          variant="outline"
          className="self-start"
          disabled={busy !== null}
          onClick={() => go('portal', () => openBillingPortal())}
        >
          <ExternalLink />
          Payment method and invoices
        </Button>
      )}
    </>
  )
}
