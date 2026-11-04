import { createFileRoute, useRouter } from '@tanstack/react-router'
import { Download, Loader2, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient } from '@/lib/auth-client'
import { deleteMyAccount, exportMyData } from '@/server/account'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/privacy')({ component: Privacy })

function Privacy() {
  const { session } = Route.useRouteContext()
  const router = useRouter()
  const [exporting, setExporting] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [deleting, setDeleting] = useState(false)
  return (
    <>
      <SettingsHeader title="Privacy & data" description="What we keep, how to take it with you, and how to leave." />
      <Card>
        <CardHeader>
          <CardTitle>How your media is handled</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 pt-6 text-sm text-muted-foreground">
          <p>
            Transcription, face tracking and background removal run on your device. The audio and video never leave it
            for those.
          </p>
          <p>
            Text features (assistant, scripts, highlights, translation) send transcript text to the AI model your
            workspace chose.
          </p>
          <p>Uploaded media is stored privately for your workspace and only reachable by people you give access.</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Download your data</CardTitle>
          <CardDescription>
            A JSON file with your profile, workspaces, comments and the projects of workspaces you own.
          </CardDescription>
        </CardHeader>
        <CardFooter className="pt-6">
          <Button
            variant="outline"
            disabled={exporting}
            data-testid="export-data"
            onClick={async () => {
              setExporting(true)
              try {
                const data = await exportMyData()
                const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
                const a = document.createElement('a')
                a.href = url
                a.download = `frameloom-data-${new Date().toISOString().slice(0, 10)}.json`
                a.click()
                setTimeout(() => URL.revokeObjectURL(url), 5000)
              } catch (e) {
                toast.error(e instanceof Error ? e.message : 'Export failed')
              } finally {
                setExporting(false)
              }
            }}
          >
            {exporting ? <Loader2 className="animate-spin" /> : <Download />}
            Download my data
          </Button>
        </CardFooter>
      </Card>
      <Card className="border-destructive/40">
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            setDeleting(true)
            try {
              await deleteMyAccount({ data: { confirm } })
              await authClient.signOut().catch(() => {})
              await router.navigate({ to: '/sign-in' })
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Could not delete your account')
              setDeleting(false)
            }
          }}
        >
          <CardHeader>
            <CardTitle className="text-destructive">Delete account</CardTitle>
            <CardDescription>
              Workspaces only you belong to are deleted with all their projects and media. In shared workspaces your
              projects are handed to another owner. This can’t be undone.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 pt-6">
            <Label htmlFor="confirm-delete-account">Type your email ({session.user.email}) to confirm</Label>
            <Input
              id="confirm-delete-account"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="max-w-sm"
            />
          </CardContent>
          <CardFooter className="pt-6">
            <Button
              type="submit"
              variant="destructive"
              disabled={deleting || confirm.trim().toLowerCase() !== session.user.email.toLowerCase()}
              data-testid="delete-account"
            >
              <Trash2 />
              Delete my account
            </Button>
          </CardFooter>
        </form>
      </Card>
    </>
  )
}
