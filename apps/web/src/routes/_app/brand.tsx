import { CAPTION_PRESETS } from '@frameloom/schema'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { Globe, ImagePlus, Loader2, Palette, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Page, PageHeader } from '@/components/app/page'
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { BRAND_FONTS, type BrandKit, type BrandKitData, WATERMARK_POSITIONS } from '@/features/brand/kit'
import { AssetThumb, LibraryPicker } from '@/features/media/library-picker'
import { dataUrlToFile, uploadToLibrary } from '@/features/media/uploader'
import { createBrandKit, deleteBrandKit, importBrandFromWebsite, listBrandKits, updateBrandKit } from '@/server/brand'
import { getLibraryAssets } from '@/server/library'

export const Route = createFileRoute('/_app/brand')({
  head: () => ({ meta: [{ title: 'Brand kit · Frameloom' }] }),
  component: Brand,
})

export const brandKitsQuery = { queryKey: ['brand-kits'], queryFn: () => listBrandKits() }

const PRESET_LABEL: Record<string, string> = {
  'bold-pop': 'Bold Pop',
  karaoke: 'Karaoke',
  minimal: 'Minimal',
  boxed: 'Boxed',
  neon: 'Neon',
  typewriter: 'Typewriter',
}

function useAssetThumbs(ids: (string | null)[]) {
  const wanted = ids.filter((x): x is string => !!x)
  return useQuery({
    queryKey: ['asset-thumbs', wanted],
    queryFn: () => getLibraryAssets({ data: { ids: wanted } }),
    enabled: wanted.length > 0,
  }).data
}

function Brand() {
  const qc = useQueryClient()
  const { data: kits, isLoading } = useQuery(brandKitsQuery)
  const [editing, setEditing] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const refresh = () => qc.invalidateQueries({ queryKey: ['brand-kits'] })
  const create = useMutation({
    mutationFn: () => createBrandKit({ data: { name: kits?.length ? `Brand kit ${kits.length + 1}` : 'My brand' } }),
    onSuccess: ({ id }) => {
      void refresh()
      setEditing(id)
    },
  })
  const kit = kits?.find((k) => k.id === editing) ?? null

  return (
    <Page>
      <PageHeader
        title="Brand kit"
        description="Colours, fonts, logo and caption style your team applies with one click in the editor."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setImporting(true)} data-testid="import-website">
              <Globe />
              Import from website
            </Button>
            <Button onClick={() => create.mutate()} disabled={create.isPending} data-testid="new-brand-kit">
              <Plus />
              New brand kit
            </Button>
          </div>
        }
      />
      {isLoading ? (
        <div className="grid gap-5 md:grid-cols-2">
          <Skeleton className="h-48 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
      ) : kits?.length ? (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3" data-testid="brand-kits">
          {kits.map((k) => (
            <KitCard key={k.id} kit={k} onEdit={() => setEditing(k.id)} />
          ))}
        </div>
      ) : (
        <div className="grid place-items-center gap-3 rounded-xl border border-dashed p-12 text-center">
          <Palette className="size-6 text-muted-foreground" />
          <p className="font-medium">No brand kit yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Paste your website and we’ll pull your colours and logo, or set one up by hand.
          </p>
        </div>
      )}
      <KitSheet kit={kit} onClose={() => setEditing(null)} onSaved={() => void refresh()} />
      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        onCreated={(id) => {
          void refresh()
          setEditing(id)
        }}
      />
    </Page>
  )
}

function KitCard({ kit, onEdit }: { kit: BrandKit; onEdit: () => void }) {
  const d = kit.data
  const thumbs = useAssetThumbs([d.logoAssetId])
  const logo = thumbs?.find((a) => a.id === d.logoAssetId)
  return (
    <button
      type="button"
      onClick={onEdit}
      className="flex flex-col gap-4 rounded-xl border bg-card p-5 text-left transition-colors hover:border-primary/40"
      data-testid="brand-kit-card"
      aria-label={`Edit ${kit.name}`}
    >
      <div className="flex items-center gap-3">
        <span className="grid size-12 place-items-center overflow-hidden rounded-lg border bg-muted">
          {logo ? (
            <AssetThumb a={logo} className="size-full object-contain" />
          ) : (
            <ImagePlus className="size-5 text-muted-foreground" />
          )}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{kit.name}</span>
          <span className="truncate text-xs text-muted-foreground">{d.website || 'No website'}</span>
        </span>
      </div>
      <div className="flex gap-1.5">
        {d.colors.length ? (
          d.colors.map((c) => <span key={c} className="size-7 rounded-md border" style={{ background: c }} title={c} />)
        ) : (
          <span className="text-xs text-muted-foreground">No colours yet</span>
        )}
      </div>
      <div className="flex flex-col gap-0.5">
        <span className="text-lg font-bold" style={{ fontFamily: d.headingFont }}>
          Heading · {d.headingFont.replace(' Variable', '')}
        </span>
        <span className="text-sm text-muted-foreground" style={{ fontFamily: d.bodyFont }}>
          Body text · {d.bodyFont.replace(' Variable', '')}
        </span>
      </div>
    </button>
  )
}

function KitSheet({ kit, onClose, onSaved }: { kit: BrandKit | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState('')
  const [d, setD] = useState<BrandKitData | null>(null)
  const [pick, setPick] = useState<null | 'logo' | 'intro' | 'outro'>(null)
  const [newColor, setNewColor] = useState('#f97316')
  useEffect(() => {
    setName(kit?.name ?? '')
    setD(kit ? structuredClone(kit.data) : null)
  }, [kit])
  const thumbs = useAssetThumbs(d ? [d.logoAssetId, d.introAssetId, d.outroAssetId] : [])
  const thumb = (id: string | null) => thumbs?.find((a) => a.id === id)
  const save = useMutation({
    mutationFn: () => updateBrandKit({ data: { id: kit!.id, name: name.trim() || kit!.name, data: d! } }),
    onSuccess: () => {
      toast.success('Brand kit saved')
      onSaved()
      onClose()
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save'),
  })
  const remove = useMutation({
    mutationFn: () => deleteBrandKit({ data: { id: kit!.id } }),
    onSuccess: () => {
      toast.success('Brand kit deleted')
      onSaved()
      onClose()
    },
  })
  const set = (patch: Partial<BrandKitData>) => setD((x) => (x ? { ...x, ...patch } : x))

  const slot = (key: 'logo' | 'intro' | 'outro', label: string, id: string | null, clear: () => void) => (
    <div className="flex items-center gap-3">
      <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted">
        {thumb(id) ? (
          <AssetThumb
            a={thumb(id)!}
            className={key === 'logo' ? 'size-full object-contain' : 'size-full object-cover'}
          />
        ) : (
          <ImagePlus className="size-4 text-muted-foreground" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm">{label}</span>
        <span className="truncate text-xs text-muted-foreground">{thumb(id)?.name ?? 'None'}</span>
      </span>
      <Button variant="outline" size="sm" onClick={() => setPick(key)} data-testid={`pick-${key}`}>
        Choose
      </Button>
      {id && (
        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${label}`} onClick={clear}>
          <X />
        </Button>
      )}
    </div>
  )

  return (
    <Sheet open={!!kit} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-lg" data-testid="brand-sheet">
        <SheetHeader>
          <SheetTitle>Edit brand kit</SheetTitle>
          <SheetDescription>Applied from the Brand button in the editor.</SheetDescription>
        </SheetHeader>
        {d && (
          <div className="flex flex-col gap-6 px-4 pb-6">
            <div className="grid gap-2">
              <Label htmlFor="kit-name">Name</Label>
              <Input id="kit-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>

            <section className="grid gap-3">
              <h3 className="text-sm font-medium">Colours</h3>
              <div className="flex flex-wrap items-center gap-2" data-testid="kit-colors">
                {d.colors.map((c) => (
                  <span key={c} className="group relative">
                    <span className="block size-9 rounded-lg border" style={{ background: c }} title={c} />
                    <button
                      type="button"
                      aria-label={`Remove colour ${c}`}
                      onClick={() => set({ colors: d.colors.filter((x) => x !== c) })}
                      className="absolute -top-1.5 -right-1.5 hidden size-4 place-items-center rounded-full bg-foreground text-background group-hover:grid"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                {d.colors.length < 8 && (
                  <span className="flex items-center gap-1.5">
                    <input
                      type="color"
                      aria-label="New colour"
                      value={newColor}
                      onChange={(e) => setNewColor(e.target.value)}
                      className="size-9 cursor-pointer rounded-lg border bg-transparent"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => !d.colors.includes(newColor) && set({ colors: [...d.colors, newColor] })}
                    >
                      Add
                    </Button>
                  </span>
                )}
              </div>
            </section>

            <section className="grid grid-cols-2 gap-3">
              {(['headingFont', 'bodyFont'] as const).map((k) => (
                <div key={k} className="grid gap-2">
                  <Label>{k === 'headingFont' ? 'Heading font' : 'Body font'}</Label>
                  <Select value={d[k]} onValueChange={(v) => set({ [k]: v })}>
                    <SelectTrigger className="w-full" aria-label={k === 'headingFont' ? 'Heading font' : 'Body font'}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {BRAND_FONTS.map((f) => (
                        <SelectItem key={f} value={f} style={{ fontFamily: f }}>
                          {f.replace(' Variable', '')}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </section>

            <Separator />
            <section className="grid gap-3">
              <h3 className="text-sm font-medium">Logo & bumpers</h3>
              {slot('logo', 'Logo', d.logoAssetId, () => set({ logoAssetId: null }))}
              {slot('intro', 'Intro clip', d.introAssetId, () => set({ introAssetId: null }))}
              {slot('outro', 'Outro clip', d.outroAssetId, () => set({ outroAssetId: null }))}
            </section>

            <section className="grid gap-3">
              <div className="flex items-center justify-between">
                <Label htmlFor="wm">Logo watermark</Label>
                <Switch
                  id="wm"
                  checked={d.watermark.enabled}
                  onCheckedChange={(enabled) => set({ watermark: { ...d.watermark, enabled } })}
                />
              </div>
              {d.watermark.enabled && (
                <div className="grid grid-cols-2 gap-3">
                  <Select
                    value={d.watermark.position}
                    onValueChange={(v) =>
                      set({ watermark: { ...d.watermark, position: v as BrandKitData['watermark']['position'] } })
                    }
                  >
                    <SelectTrigger className="w-full" aria-label="Watermark position">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WATERMARK_POSITIONS.map((p) => (
                        <SelectItem key={p} value={p} className="capitalize">
                          {p.replace('-', ' ')}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <label className="flex items-center gap-2 text-sm">
                    Opacity
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={Math.round(d.watermark.opacity * 100)}
                      onChange={(e) => set({ watermark: { ...d.watermark, opacity: Number(e.target.value) / 100 } })}
                      className="min-w-0 flex-1 accent-primary"
                      aria-label="Watermark opacity"
                    />
                  </label>
                </div>
              )}
            </section>

            <Separator />
            <section className="grid gap-3">
              <h3 className="text-sm font-medium">Captions</h3>
              <div className="grid grid-cols-2 gap-3">
                <Select
                  value={d.caption.preset}
                  onValueChange={(v) =>
                    set({ caption: { ...d.caption, preset: v as BrandKitData['caption']['preset'] } })
                  }
                >
                  <SelectTrigger className="w-full" aria-label="Caption style">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CAPTION_PRESETS.map((p) => (
                      <SelectItem key={p} value={p}>
                        {PRESET_LABEL[p]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <label className="flex items-center gap-2 text-sm">
                  Highlight
                  <input
                    type="color"
                    aria-label="Caption highlight colour"
                    value={d.caption.highlight}
                    onChange={(e) => set({ caption: { ...d.caption, highlight: e.target.value } })}
                    className="size-8 cursor-pointer rounded-md border bg-transparent"
                  />
                </label>
              </div>
            </section>

            <section className="grid gap-2">
              <Label htmlFor="voice">Brand voice</Label>
              <Textarea
                id="voice"
                rows={3}
                placeholder="e.g. Friendly and direct. Short sentences. No jargon."
                value={d.voice}
                onChange={(e) => set({ voice: e.target.value })}
              />
              <span className="text-xs text-muted-foreground">
                The AI uses this when it writes titles and post text.
              </span>
            </section>

            <div className="flex gap-2">
              <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="save-brand-kit">
                Save brand kit
              </Button>
              <Button variant="ghost" className="text-destructive" onClick={() => remove.mutate()}>
                <Trash2 />
                Delete
              </Button>
            </div>
            <LibraryPicker
              open={pick !== null}
              onOpenChange={(o) => !o && setPick(null)}
              kind={pick === 'logo' ? 'image' : 'video'}
              title={
                pick === 'logo' ? 'Choose a logo' : pick === 'intro' ? 'Choose an intro clip' : 'Choose an outro clip'
              }
              onPick={(a) =>
                set(
                  pick === 'logo'
                    ? { logoAssetId: a.id }
                    : pick === 'intro'
                      ? { introAssetId: a.id }
                      : { outroAssetId: a.id },
                )
              }
            />
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}

function ImportDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onCreated: (id: string) => void
}) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  async function run() {
    try {
      setBusy('Reading the website…')
      const r = await importBrandFromWebsite({ data: { url } })
      let logoAssetId: string | null = null
      if (r.logo) {
        setBusy('Adding the logo to your library…')
        try {
          logoAssetId = (await uploadToLibrary(await dataUrlToFile(r.logo.dataUrl, r.logo.name))).id
        } catch {
          toast.warning('Found a logo but could not add it. You can upload it yourself.')
        }
      }
      const { id } = await createBrandKit({
        data: {
          name: r.name || 'Imported brand',
          data: {
            colors: r.colors,
            logoAssetId,
            website: r.website,
            voice: r.description,
            ...(r.colors[0]
              ? { caption: { preset: 'bold-pop' as const, highlight: r.colors[0], color: '#ffffff' } }
              : {}),
          },
        },
      })
      toast.success(`Imported ${r.name}: ${r.colors.length} colours${logoAssetId ? ' and the logo' : ''}`)
      onOpenChange(false)
      setUrl('')
      onCreated(id)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not import from that website')
    } finally {
      setBusy(null)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (url.trim()) void run()
          }}
        >
          <DialogHeader>
            <DialogTitle>Import from website</DialogTitle>
            <DialogDescription>
              We read the page’s colours, logo and description. You can edit everything after.
            </DialogDescription>
          </DialogHeader>
          <Input
            aria-label="Website address"
            placeholder="yourcompany.com"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoFocus
          />
          {busy && (
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {busy}
            </span>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={!!busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={!!busy} data-testid="run-import">
              Import
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
