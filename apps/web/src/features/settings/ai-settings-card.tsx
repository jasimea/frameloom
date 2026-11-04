import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getAiOverview, updateAiSettings } from '@/server/ai-settings'

export function AiSettingsCard() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['ai-overview'], queryFn: () => getAiOverview() })
  const [model, setModel] = useState<string>('')
  const [limit, setLimit] = useState('')
  useEffect(() => {
    if (!data) return
    setModel(data.assistantModel)
    setLimit((data.monthlyLimitCents / 100).toFixed(2))
  }, [data])
  const save = useMutation({
    mutationFn: () =>
      updateAiSettings({ data: { assistantModel: model, monthlyLimitCents: Math.round(Number(limit) * 100) } }),
    onSuccess: () => {
      toast.success('AI settings saved')
      void qc.invalidateQueries({ queryKey: ['ai-overview'] })
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save'),
  })

  if (!data) return null
  const spent = data.usage.costMicros / 1e6
  const cap = data.monthlyLimitCents / 100
  const pct = cap > 0 ? Math.min(100, (spent / cap) * 100) : 100
  const limitValid = limit !== '' && Number(limit) >= 0 && Number(limit) <= 10_000

  return (
    <Card data-testid="ai-settings">
      <CardHeader>
        <CardTitle>AI and models</CardTitle>
        <CardDescription>
          The assistant uses your configured model provider. Captions and transcripts run on your device for free.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 pt-6">
        <div className="flex items-center gap-2 text-sm">
          {data.configured ? (
            <>
              <CheckCircle2 className="size-4 text-success" />
              Connected: {data.models.map((m) => m.label).join(', ')}.
            </>
          ) : (
            <>
              <AlertTriangle className="size-4 text-destructive" />
              No AI provider is configured. Add AI_BASE_URL (OpenAI-compatible) or OPENROUTER_API_KEY to the server.
            </>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label>Assistant model</Label>
            <Select value={model} onValueChange={setModel} disabled={!data.canEdit}>
              <SelectTrigger className="w-full" aria-label="Assistant model">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {data.models.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ai-limit">Monthly spending limit (USD)</Label>
            <Input
              id="ai-limit"
              inputMode="decimal"
              value={limit}
              onChange={(e) => setLimit(e.target.value.replace(/[^\d.]/g, ''))}
              disabled={!data.canEdit}
              aria-invalid={!limitValid}
            />
          </div>
        </div>
        <div className="grid gap-2">
          <div className="flex justify-between text-sm">
            <span>
              ${spent.toFixed(2)} used this month · {data.usage.requests} requests
            </span>
            <span className="text-muted-foreground">{cap > 0 ? `${Math.round(pct)}%` : 'Paused'}</span>
          </div>
          <Progress aria-label="AI spending this month" value={pct} className="h-2" />
          <span className="text-xs text-muted-foreground">
            {(data.usage.inputTokens + data.usage.outputTokens).toLocaleString()} tokens. AI features pause when the
            limit is reached.
          </span>
        </div>
      </CardContent>
      {data.canEdit && (
        <CardFooter className="justify-end pt-6">
          <Button onClick={() => save.mutate()} disabled={save.isPending || !limitValid}>
            Save AI settings
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}
