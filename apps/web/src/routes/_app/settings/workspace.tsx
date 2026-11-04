import { createFileRoute, useRouter } from '@tanstack/react-router'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient } from '@/lib/auth-client'
import { planOf } from '@/lib/plans'
import { atLeast } from '@/lib/roles'
import { createWorkspace, deleteWorkspace, updateWorkspace } from '@/server/team'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/workspace')({ component: WorkspaceSettings })

function WorkspaceSettings() {
  const { session } = Route.useRouteContext()
  const router = useRouter()
  const ws = session.workspace!
  const [name, setName] = useState(ws.name)
  const [newName, setNewName] = useState('')
  const [confirm, setConfirm] = useState('')
  const admin = atLeast(ws.role, 'admin')
  const owner = ws.role === 'owner'
  const switchTo = async (id: string) => {
    await authClient.organization.setActive({ organizationId: id })
    await router.invalidate()
  }
  return (
    <>
      <SettingsHeader title="Workspace" description={`${planOf(ws.plan).name} plan`} />
      <Card>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            try {
              await updateWorkspace({ data: { name } })
              toast.success('Workspace renamed')
              await router.invalidate()
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Could not save')
            }
          }}
        >
          <CardHeader>
            <CardTitle>Name</CardTitle>
            <CardDescription>Shown in the sidebar, invites and review links.</CardDescription>
          </CardHeader>
          <CardContent className="pt-6">
            <Input
              aria-label="Workspace name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!admin}
              className="max-w-sm"
            />
          </CardContent>
          <CardFooter className="justify-end pt-6">
            <Button type="submit" disabled={!admin || !name.trim() || name === ws.name}>
              Save
            </Button>
          </CardFooter>
        </form>
      </Card>
      <Card>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            try {
              const { id } = await createWorkspace({ data: { name: newName } })
              toast.success(`Created ${newName}`)
              setNewName('')
              await switchTo(id)
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Could not create the workspace')
            }
          }}
        >
          <CardHeader>
            <CardTitle>New workspace</CardTitle>
            <CardDescription>
              Keep clients or brands separate. You’ll be its owner; switch from the sidebar.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2 pt-6">
            <Input
              placeholder="e.g. Acme client work"
              aria-label="New workspace name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="max-w-sm"
            />
            <Button type="submit" variant="outline" disabled={!newName.trim()} data-testid="create-workspace">
              <Plus />
              Create
            </Button>
          </CardContent>
        </form>
      </Card>
      {owner && (
        <Card className="border-destructive/40">
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              try {
                await deleteWorkspace({ data: { confirm } })
                toast.success(`Deleted ${ws.name}`)
                await router.invalidate()
                await router.navigate({ to: '/' })
              } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Could not delete the workspace')
              }
            }}
          >
            <CardHeader>
              <CardTitle className="text-destructive">Delete workspace</CardTitle>
              <CardDescription>
                Deletes every project, template, brand kit and media file in it for everyone.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2 pt-6">
              <Label htmlFor="confirm-ws">Type {ws.name} to confirm</Label>
              <Input
                id="confirm-ws"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="max-w-sm"
              />
            </CardContent>
            <CardFooter className="pt-6">
              <Button type="submit" variant="destructive" disabled={confirm.trim() !== ws.name}>
                <Trash2 />
                Delete workspace
              </Button>
            </CardFooter>
          </form>
        </Card>
      )}
    </>
  )
}
