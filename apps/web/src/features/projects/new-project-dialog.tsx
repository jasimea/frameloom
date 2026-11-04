import { ASPECTS, type AspectKey } from '@frameloom/schema'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { createProject } from '@/server/projects'

const shapes: Record<AspectKey, string> = { '9:16': 'h-10 w-6', '16:9': 'h-6 w-10', '1:1': 'size-8', '4:5': 'h-9 w-7' }

export function NewProjectDialog({
  open,
  onOpenChange,
  folderId,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  folderId?: string
}) {
  const navigate = useNavigate()
  const [name, setName] = useState('Untitled project')
  const [aspect, setAspect] = useState<AspectKey>('9:16')
  const [busy, setBusy] = useState(false)

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const { id } = await createProject({ data: { name, aspect, folderId: folderId ?? null } })
      onOpenChange(false)
      await navigate({ to: '/edit/$projectId', params: { projectId: id } })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create the project')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={create} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>Pick a shape. You can change it later.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="project-name">Name</Label>
            <Input id="project-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          </div>
          <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Aspect ratio">
            {(Object.keys(ASPECTS) as AspectKey[]).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={aspect === k}
                onClick={() => setAspect(k)}
                className={cn(
                  'flex flex-col items-center gap-2 rounded-lg border p-3 text-xs font-medium',
                  aspect === k ? 'border-primary/50 bg-primary/10 text-primary-text' : 'hover:bg-accent',
                )}
              >
                <span className="grid h-10 place-items-center">
                  <span className={cn('rounded-sm border-2 border-current', shapes[k])} />
                </span>
                {k}
              </button>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Creating…' : 'Create project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
