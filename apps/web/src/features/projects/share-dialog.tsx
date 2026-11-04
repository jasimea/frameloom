import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Link2, Loader2, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { copyText } from '@/lib/clipboard'
import { listShares, shareProject, unshareProject } from '@/server/projects'

const ACCESS = { edit: 'Can edit', view: 'Can view' } as const
type Access = keyof typeof ACCESS

/** Share a project with people by email: Can edit / Can view. */
export function ShareDialog({
  project,
  onOpenChange,
}: {
  project: { id: string; name: string } | null
  onOpenChange: (open: boolean) => void
}) {
  const qc = useQueryClient()
  const id = project?.id ?? ''
  const key = ['shares', id]
  const { data: shares, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => listShares({ data: { projectId: id } }),
    enabled: !!project,
  })
  const [email, setEmail] = useState('')
  const [access, setAccess] = useState<Access>('edit')
  const [copied, setCopied] = useState(false)

  const share = useMutation({
    mutationFn: (v: { email: string; access: Access }) => shareProject({ data: { projectId: id, ...v } }),
    onSuccess: (r, v) => {
      toast.success(
        r.existingUser
          ? `Shared with ${v.email}`
          : `Shared with ${v.email}. They’ll see it after signing up with that email.`,
      )
      setEmail('')
      void qc.invalidateQueries({ queryKey: key })
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not share'),
  })
  const remove = useMutation({
    mutationFn: (e: string) => unshareProject({ data: { projectId: id, email: e } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  })

  return (
    <Dialog open={!!project} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="share-dialog">
        <DialogHeader>
          <DialogTitle>Share “{project?.name}”</DialogTitle>
          <DialogDescription>People you add can open it from “Shared with me”.</DialogDescription>
        </DialogHeader>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (email.trim()) share.mutate({ email: email.trim(), access })
          }}
        >
          <Input
            type="email"
            required
            placeholder="name@company.com"
            aria-label="Email to share with"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="min-w-0 flex-1"
          />
          <Select value={access} onValueChange={(v) => setAccess(v as Access)}>
            <SelectTrigger className="w-[118px]" aria-label="Access">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="edit">{ACCESS.edit}</SelectItem>
              <SelectItem value="view">{ACCESS.view}</SelectItem>
            </SelectContent>
          </Select>
          <Button type="submit" disabled={share.isPending} data-testid="share-submit">
            {share.isPending ? <Loader2 className="animate-spin" /> : 'Share'}
          </Button>
        </form>

        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">People with access</span>
          {isLoading ? (
            <span className="py-2 text-sm text-muted-foreground">Loading…</span>
          ) : shares?.length ? (
            <ul className="flex flex-col" data-testid="share-list">
              {shares.map((s) => (
                <li key={s.email} className="flex items-center gap-3 py-1.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium uppercase">
                    {(s.name ?? s.email).slice(0, 2)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">{s.name ?? s.email}</span>
                    {s.name && <span className="truncate text-xs text-muted-foreground">{s.email}</span>}
                    {!s.name && <span className="text-xs text-muted-foreground">Invited, no account yet</span>}
                  </span>
                  <Select value={s.access} onValueChange={(v) => share.mutate({ email: s.email, access: v as Access })}>
                    <SelectTrigger size="sm" className="w-[108px]" aria-label={`Access for ${s.email}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="edit">{ACCESS.edit}</SelectItem>
                      <SelectItem value="view">{ACCESS.view}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${s.email}`}
                    onClick={() => remove.mutate(s.email)}
                  >
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <span className="py-2 text-sm text-muted-foreground">Only your workspace has access.</span>
          )}
        </div>

        <Button
          variant="outline"
          className="self-start"
          onClick={async () => {
            if (!(await copyText(`${location.origin}/edit/${id}`))) return
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? <Check /> : <Link2 />}
          {copied ? 'Link copied' : 'Copy link'}
        </Button>
      </DialogContent>
    </Dialog>
  )
}
