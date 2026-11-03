import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { Page, PageHeader } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AiSettingsCard } from '@/features/settings/ai-settings-card'
import { authClient } from '@/lib/auth-client'
import { type ThemeMode, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

export const Route = createFileRoute('/_app/settings')({
  component: Settings,
})

const themes: { id: ThemeMode; label: string; preview: string }[] = [
  { id: 'dark', label: 'Dark', preview: 'bg-[#09090b]' },
  { id: 'light', label: 'Light', preview: 'bg-white' },
  { id: 'system', label: 'Match system', preview: 'bg-[linear-gradient(90deg,#09090b_50%,#fff_50%)]' },
]

function Settings() {
  const { session } = Route.useRouteContext()
  const router = useRouter()
  const { mode, setMode } = useTheme()
  const [name, setName] = useState(session.user.name)
  const [saving, setSaving] = useState(false)

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    const { error } = await authClient.updateUser({ name })
    setSaving(false)
    if (error) return toast.error(error.message ?? 'Could not save your profile')
    toast.success('Profile saved')
    await router.invalidate()
  }

  return (
    <Page className="max-w-3xl">
      <PageHeader title="Settings" description="Your profile, how Frameloom looks, and AI settings." />

      <Card>
        <form onSubmit={saveProfile}>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
            <CardDescription>How you appear to people in your workspace.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 pt-6 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="name">Full name</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="email">Email</Label>
              <Input id="email" value={session.user.email} disabled />
            </div>
          </CardContent>
          <CardFooter className="justify-end pt-6">
            <Button type="submit" disabled={saving || name.trim() === session.user.name}>
              {saving ? 'Saving…' : 'Save profile'}
            </Button>
          </CardFooter>
        </form>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
          <CardDescription>The video preview always stays dark so colors are judged correctly.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-3 gap-4" role="radiogroup" aria-label="Theme">
          {themes.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={mode === t.id}
              onClick={() => setMode(t.id)}
              className="flex flex-col gap-2 text-left"
              data-testid={`theme-${t.id}`}
            >
              <span className={cn('h-20 rounded-lg border', t.preview, mode === t.id && 'border-2 border-primary')} />
              <span className="text-sm">{t.label}</span>
            </button>
          ))}
        </CardContent>
      </Card>
      <AiSettingsCard />
    </Page>
  )
}
