import { formatTime } from '@frameloom/engine'
import { useQuery } from '@tanstack/react-query'
import { Image as ImageIcon, Music, Video } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { type LibraryAsset, listLibrary } from '@/server/library'

export function AssetThumb({ a, className }: { a: Pick<LibraryAsset, 'kind' | 'thumbnail'>; className?: string }) {
  const Icon = a.kind === 'video' ? Video : a.kind === 'audio' ? Music : ImageIcon
  return a.thumbnail ? (
    <img src={a.thumbnail} alt="" className={className ?? 'size-full object-cover'} />
  ) : (
    <Icon className="size-5 text-muted-foreground" />
  )
}

/** Choose one item from the workspace library. */
export function LibraryPicker(props: {
  open: boolean
  onOpenChange: (o: boolean) => void
  kind?: 'video' | 'audio' | 'image'
  /** Show only these kinds (client-side filter on top of `kind`). */
  kinds?: ('video' | 'audio' | 'image')[]
  /** Assets already in use here get an "Added" badge. */
  added?: Set<string>
  title: string
  onPick: (a: LibraryAsset) => void
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['library', { kind: props.kind }],
    queryFn: () => listLibrary({ data: { kind: props.kind } }),
    enabled: props.open,
  })
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>From your workspace library. Upload more on the Library page.</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-24 rounded-lg" />
            ))}
          </div>
        ) : (data ?? []).filter((a) => !props.kinds || props.kinds.includes(a.kind)).length ? (
          <div
            className="grid max-h-[60vh] grid-cols-3 gap-3 overflow-y-auto sm:grid-cols-4"
            data-testid="library-picker"
          >
            {data!
              .filter((a) => !props.kinds || props.kinds.includes(a.kind))
              .map((a) => (
                <button
                  key={a.id}
                  type="button"
                  aria-label={`Choose ${a.name}`}
                  onClick={() => {
                    props.onPick(a)
                    props.onOpenChange(false)
                  }}
                  className="flex flex-col gap-1 rounded-lg p-1 text-left hover:bg-accent"
                >
                  <span className="relative grid h-20 place-items-center overflow-hidden rounded-md border bg-muted">
                    <AssetThumb a={a} />
                    {props.added?.has(a.id) && (
                      <span className="absolute top-1 left-1 rounded bg-black/65 px-1 text-[10px] text-white">
                        In project
                      </span>
                    )}
                    {a.kind !== 'image' && (
                      <span className="absolute right-1 bottom-1 rounded bg-black/65 px-1 font-mono text-[10px] text-white">
                        {formatTime(a.duration)}
                      </span>
                    )}
                  </span>
                  <span className="truncate text-xs">{a.name}</span>
                </button>
              ))}
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No {props.kind ? `${props.kind === 'image' ? 'images' : props.kind}` : 'media'} in the library yet.
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
