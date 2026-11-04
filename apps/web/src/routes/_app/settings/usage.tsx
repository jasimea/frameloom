import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { getUsage } from '@/server/account'
import { formatBytes } from '../library'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/usage')({ component: Usage })

const FEATURE: Record<string, string> = {
  assistant: 'Assistant',
  shorts: 'Long video to shorts',
  script: 'Script to video',
  translate: 'Translation',
  broll: 'B-roll',
  'post-text': 'Post text',
}
const usd = (micros: number) => `$${(micros / 1e6).toFixed(micros < 10_000 ? 4 : 2)}`

function Meter({ label, value, max, text }: { label: string; value: number; max: number; text: string }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between text-sm">
        <span>{label}</span>
        <span className="text-muted-foreground">{text}</span>
      </div>
      <Progress value={Math.min(100, (value / Math.max(1, max)) * 100)} className="h-1.5" aria-label={label} />
    </div>
  )
}

function Usage() {
  const { data } = useQuery({ queryKey: ['usage'], queryFn: () => getUsage() })
  if (!data) return <SettingsHeader title="Usage" />
  const spent = data.ai.features.reduce((n, f) => n + f.costMicros, 0)
  return (
    <>
      <SettingsHeader
        title="Usage"
        description={`This month, since ${new Date(data.since).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}.`}
      />
      <Card>
        <CardContent className="flex flex-col gap-5" data-testid="usage-meters">
          <Meter
            label="AI budget"
            value={spent}
            max={data.ai.limitCents * 10_000}
            text={`${usd(spent)} of $${(data.ai.limitCents / 100).toFixed(2)}`}
          />
          <Meter
            label="Seats"
            value={data.seats.used}
            max={data.seats.limit}
            text={`${data.seats.used} of ${data.seats.limit}`}
          />
          <Meter
            label="Storage"
            value={data.storage.bytes}
            max={data.storage.limitBytes}
            text={`${formatBytes(data.storage.bytes)} of ${formatBytes(data.storage.limitBytes)}`}
          />
          <p className="text-sm text-muted-foreground">
            {data.projects} projects. Need more?{' '}
            <Link to="/settings/billing" className="text-primary-text underline underline-offset-2">
              Compare plans
            </Link>
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>AI by feature</CardTitle>
        </CardHeader>
        <CardContent className="pt-6">
          {data.ai.features.length ? (
            <table className="w-full text-sm" data-testid="usage-table">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="pb-2 font-medium">Feature</th>
                  <th className="pb-2 text-right font-medium">Requests</th>
                  <th className="pb-2 text-right font-medium">Tokens</th>
                  <th className="pb-2 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody>
                {data.ai.features.map((f) => (
                  <tr key={f.feature} className="border-t">
                    <td className="py-2">{FEATURE[f.feature] ?? f.feature}</td>
                    <td className="py-2 text-right tabular-nums">{f.requests}</td>
                    <td className="py-2 text-right tabular-nums">
                      {(f.inputTokens + f.outputTokens).toLocaleString()}
                    </td>
                    <td className="py-2 text-right tabular-nums">{usd(f.costMicros)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-muted-foreground">No AI use yet this month.</p>
          )}
        </CardContent>
      </Card>
    </>
  )
}
