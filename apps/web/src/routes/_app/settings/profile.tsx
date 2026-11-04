import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient } from '@/lib/auth-client'
import { ROLE_LABEL } from '@/lib/roles'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/profile')({ component: Profile })

function Profile() {
  const { session } = Route.useRouteContext()
  const router = useRouter()
  const [name, setName] = useState(session.user.name)
  const [saving, setSaving] = useState(false)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    const { error } = await authClient.updateUser({ name })
    setSaving(false)
    if (error) return toast.error(error.message ?? 'Could not save your profile')
    toast.success('Profile saved')
    await router.invalidate()
  }
  return (
    <>
      <SettingsHeader title="Profile" description="How you appear to people in your workspaces." />
      <Card>
        <form onSubmit={save}>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="name">Full name</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="email">Email</Label>
              <Input id="email" value={session.user.email} disabled />
            </div>
            {session.workspace && (
              <p className="text-sm text-muted-foreground sm:col-span-2">
                You’re {ROLE_LABEL[session.workspace.role]} in {session.workspace.name}.
              </p>
            )}
          </CardContent>
          <CardFooter className="justify-end pt-6">
            <Button type="submit" disabled={saving || name.trim() === session.user.name}>
              {saving ? 'Saving…' : 'Save profile'}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </>
  )
}
