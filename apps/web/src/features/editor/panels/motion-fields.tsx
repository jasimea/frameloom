import {
  addAsset,
  asIconRef,
  BRAND_ICONS,
  brandIcon,
  findClip,
  fitOverlay,
  glyphPath,
  iconName,
  isGlyphRef,
  type MotionField,
  motionSize,
  motionTemplate,
  parseMotionParams,
  STICKER_COLORS,
  searchGlyphs,
  updateClip,
} from '@frameloom/engine'
import type { MotionClip } from '@frameloom/schema'
import { ImagePlus, Loader2, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { uploadToLibrary } from '@/features/media/uploader'
import { cn } from '@/lib/utils'
import { useDoc, useEditor } from '../context'
import { Section } from './ui'

type Json = MotionClip['params'][string]

/** Inspector for a motion graphic: a form built from the template's field list. */
export function MotionFields({ clip }: { clip: MotionClip }) {
  const ed = useEditor()
  const t = motionTemplate(clip.template)
  if (!t) return <p className="text-sm text-muted-foreground">Unknown graphic “{clip.template}”.</p>
  const pr = parseMotionParams(clip.template, clip.params)
  const set = (key: string, value: Json | undefined, what: string) =>
    ed.edit(`${t.label}: ${what}`, (d) => {
      const before = findClip(d, clip.id)?.clip
      const was = before?.type === 'motion' ? motionSize(d, before) : null
      updateClip(d, clip.id, { params: { [key]: value as Json } })
      const c = findClip(d, clip.id)?.clip
      if (c?.type !== 'motion') return
      if (value === undefined) delete c.params[key]
      // Content changed the card's size (more messages, longer list)? Keep it inside the frame.
      const now = motionSize(d, c)
      if (was && (now.w !== was.w || now.h !== was.h) && !c.keyframes.x?.length && !c.keyframes.y?.length)
        fitOverlay(d, c)
    })

  return (
    <Section title={t.label}>
      <div className="flex flex-col gap-3" data-testid="motion-fields">
        {t.fields.map((f) => (
          <FieldEditor key={f.key} field={f} value={pr[f.key]} onChange={(v) => set(f.key, v, f.label.toLowerCase())} />
        ))}
      </div>
    </Section>
  )
}

function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  )
}

/** Text that commits on blur or Enter (one undo step per edit, not per keystroke). */
function TextInput({
  value,
  onCommit,
  label,
  max,
  id,
}: {
  value: string
  onCommit: (v: string) => void
  label: string
  max?: number
  id?: string
}) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const commit = () => v !== value && onCommit(v)
  return (
    <Input
      id={id}
      aria-label={label}
      value={v}
      maxLength={max}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setV(value)
      }}
      className="h-8"
    />
  )
}

function FieldEditor({
  field: f,
  value,
  onChange,
}: {
  field: MotionField
  value: Json | undefined
  onChange: (v: Json | undefined) => void
}) {
  const id = `motion-${f.key}`
  switch (f.kind) {
    case 'text':
      return (
        <Row label={f.label} htmlFor={id}>
          <TextInput id={id} label={f.label} value={String(value ?? '')} max={f.max} onCommit={onChange} />
        </Row>
      )
    case 'number':
      return (
        <Row label={f.label} htmlFor={id}>
          <TextInput
            id={id}
            label={f.label}
            value={String(value ?? '')}
            onCommit={(v) => {
              const n = Number(v)
              if (Number.isFinite(n)) onChange(Math.min(f.max, Math.max(f.min, Math.round(n))))
            }}
          />
        </Row>
      )
    case 'enum':
      return (
        <Row label={f.label}>
          <Select value={String(value ?? '')} onValueChange={onChange}>
            <SelectTrigger className="h-8 w-full" aria-label={f.label}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {f.options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
      )
    case 'color':
      return (
        <Row label={f.label}>
          <ColorPicker value={typeof value === 'string' ? value : undefined} onChange={onChange} label={f.label} />
        </Row>
      )
    case 'icon':
      return (
        <Row label={f.label}>
          <IconButton value={String(value ?? '')} onChange={onChange} label={f.label} />
        </Row>
      )
    case 'icons': {
      const list = Array.isArray(value) ? value.map(String) : []
      return (
        <Row label={f.label}>
          <div className="flex flex-wrap items-center gap-1.5">
            {list.map((ref, i) => (
              <div key={`${ref}-${i}`} className="relative">
                <IconButton
                  value={ref}
                  label={`${f.label} ${i + 1}`}
                  onChange={(v) => onChange(list.map((x, j) => (j === i ? String(v) : x)))}
                />
                {list.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove ${iconName(ref) || 'logo'}`}
                    onClick={() => onChange(list.filter((_, j) => j !== i))}
                    className="absolute -top-1.5 -right-1.5 grid size-4 place-items-center rounded-full bg-foreground text-background"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
            ))}
            {list.length < f.max && (
              <IconButton
                value=""
                label={`Add to ${f.label.toLowerCase()}`}
                onChange={(v) => v && onChange([...list, String(v)])}
              />
            )}
          </div>
        </Row>
      )
    }
    case 'list': {
      const list = Array.isArray(value) ? value.map(String) : []
      return (
        <Row label={f.label}>
          <div className="flex flex-col gap-1.5">
            {list.map((item, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <TextInput
                  label={`${f.item} ${i + 1}`}
                  value={item}
                  onCommit={(v) => onChange(list.map((x, j) => (j === i ? v : x)))}
                />
                {list.length > 1 && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Remove ${f.item.toLowerCase()} ${i + 1}`}
                    onClick={() => onChange(list.filter((_, j) => j !== i))}
                  >
                    <X />
                  </Button>
                )}
              </div>
            ))}
            {list.length < f.max && (
              <Button variant="outline" size="xs" className="self-start" onClick={() => onChange([...list, f.item])}>
                <Plus />
                Add {f.item.toLowerCase()}
              </Button>
            )}
          </div>
        </Row>
      )
    }
    case 'records': {
      const list = (Array.isArray(value) ? value : []) as Record<string, Json>[]
      return (
        <Row label={f.label}>
          <div className="flex flex-col gap-2">
            {list.map((rec, i) => (
              <div key={i} className="flex flex-col gap-2 rounded-md border p-2" data-testid="motion-record">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    {f.label.replace(/s$/, '')} {i + 1}
                  </span>
                  {list.length > 1 && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Remove ${f.label.replace(/s$/, '').toLowerCase()} ${i + 1}`}
                      onClick={() => onChange(list.filter((_, j) => j !== i))}
                    >
                      <X />
                    </Button>
                  )}
                </div>
                {f.fields.map((sub) => (
                  <FieldEditor
                    key={sub.key}
                    field={{ ...sub, label: `${sub.label}` }}
                    value={rec[sub.key]}
                    onChange={(v) => onChange(list.map((x, j) => (j === i ? { ...x, [sub.key]: v as Json } : x)))}
                  />
                ))}
              </div>
            ))}
            {list.length < f.max && (
              <Button
                variant="outline"
                size="xs"
                className="self-start"
                onClick={() => onChange([...list, { ...(list[list.length - 1] ?? {}) }])}
              >
                <Plus />
                Add {f.label.replace(/s$/, '').toLowerCase()}
              </Button>
            )}
          </div>
        </Row>
      )
    }
  }
}

function ColorPicker({
  value,
  onChange,
  label,
}: {
  value?: string
  onChange: (v: string | undefined) => void
  label: string
}) {
  const { doc } = useDoc()
  const colors = [...new Set([...(doc.brand?.colors ?? []), ...STICKER_COLORS])].slice(0, 12)
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={label}>
      <button
        type="button"
        role="radio"
        aria-checked={!value}
        onClick={() => onChange(undefined)}
        className={cn(
          'h-7 rounded-full border px-2.5 text-xs',
          !value && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
        )}
      >
        Auto
      </button>
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={`${label} ${c}`}
          onClick={() => onChange(c)}
          className={cn(
            'size-7 rounded-full border',
            value === c && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
          )}
          style={{ background: c }}
        />
      ))}
    </div>
  )
}

/** A logo as the gallery shows it (brand glyph on its colour, uploaded image, or a letter). */
export function LogoTile({ value, className }: { value: string; className?: string }) {
  const { doc } = useDoc()
  const ref = asIconRef(value)
  const brand = value ? brandIcon(value) : undefined
  const glyph = isGlyphRef(ref) ? glyphPath(ref) : null
  if (glyph)
    return (
      <span className={cn('grid place-items-center rounded-[22%] bg-primary/12 text-primary-text', className)}>
        <svg
          viewBox="0 0 24 24"
          className="size-[58%]"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d={glyph} />
        </svg>
      </span>
    )
  if (value.startsWith('asset:')) {
    const id = value.slice(6)
    const a = doc.assets[id]
    return (
      <span className={cn('grid place-items-center overflow-hidden rounded-[22%] border bg-white', className)}>
        {a ? (
          <img src={`/api/media/${id}`} alt="" className="size-[84%] object-contain" />
        ) : (
          <ImagePlus className="size-1/2 text-muted-foreground" />
        )}
      </span>
    )
  }
  if (brand)
    return (
      <span className={cn('grid place-items-center rounded-[22%]', className)} style={{ background: `#${brand.hex}` }}>
        <svg viewBox="0 0 24 24" className="size-[58%]" aria-hidden>
          <path d={brand.path} fill={luma(brand.hex) > 0.62 ? '#0b0f19' : '#ffffff'} />
        </svg>
      </span>
    )
  return (
    <span className={cn('grid place-items-center rounded-[22%] border border-dashed text-muted-foreground', className)}>
      {value ? <span className="text-xs font-bold">{value[0]?.toUpperCase()}</span> : <Plus className="size-1/2" />}
    </span>
  )
}

function luma(hex: string) {
  const n = Number.parseInt(hex.slice(0, 6), 16)
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
}

function IconButton({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [open, setOpen] = useState(false)
  const name = value ? iconName(value) || 'Uploaded logo' : ''
  return (
    <>
      <button
        type="button"
        aria-label={value ? `${label}: ${name}. Change` : label}
        title={name || label}
        onClick={() => setOpen(true)}
        className="rounded-[22%] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-primary"
      >
        <LogoTile value={value} className="size-9" />
      </button>
      <IconPicker
        open={open}
        onOpenChange={setOpen}
        onPick={(v) => {
          onChange(v)
          setOpen(false)
        }}
      />
    </>
  )
}

/** Search the logo set, reuse an image from this project, or upload one. */
function IconPicker({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onPick: (v: string) => void
}) {
  const ed = useEditor()
  const { doc } = useDoc()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const needle = q.trim().toLowerCase()
  const brands = BRAND_ICONS.filter((b) => !needle || b.title.toLowerCase().includes(needle) || b.slug.includes(needle))
  const glyphs = searchGlyphs(q, needle ? 48 : 36)
  const images = Object.values(doc.assets).filter((a) => a.kind === 'image')

  async function upload(f: File) {
    setBusy(true)
    try {
      const a = await uploadToLibrary(f)
      ed.edit('Add logo image', (d) => addAsset(d, a))
      onPick(`asset:${a.id}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="logo-picker">
        <DialogHeader>
          <DialogTitle>Choose an icon or logo</DialogTitle>
          <DialogDescription>
            Icons fit any topic. Brand logos are trademarks of their owners. Or upload your own.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <Input
            placeholder="Search icons, apps and brands"
            aria-label="Search logos"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
          />
          <Button variant="outline" size="sm" onClick={() => file.current?.click()} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <ImagePlus />}
            Upload
          </Button>
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            className="hidden"
            data-testid="logo-upload"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void upload(f)
            }}
          />
        </div>
        {images.length > 0 && !needle && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">In this video</span>
            <div className="flex flex-wrap gap-2">
              {images.map((a) => (
                <button key={a.id} type="button" aria-label={`Use ${a.name}`} onClick={() => onPick(`asset:${a.id}`)}>
                  <LogoTile value={`asset:${a.id}`} className="size-10" />
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="flex max-h-80 flex-col gap-3 overflow-y-auto p-0.5">
          {glyphs.length > 0 && (
            <div className="flex flex-col gap-1.5" data-testid="icon-results">
              <span className="text-xs font-medium text-muted-foreground">Icons</span>
              <div className="grid grid-cols-8 gap-1.5">
                {glyphs.map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-label={`Icon ${g.replace(/-/g, ' ')}`}
                    title={g.replace(/-/g, ' ')}
                    onClick={() => onPick(`icon:${g}`)}
                    className="rounded-[22%] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <LogoTile value={`icon:${g}`} className="aspect-square w-full" />
                  </button>
                ))}
              </div>
            </div>
          )}
          <span className="text-xs font-medium text-muted-foreground">Apps and brands</span>
          <div className="grid grid-cols-6 gap-2">
            {brands.map((b) => (
              <button
                key={b.slug}
                type="button"
                aria-label={b.title}
                title={b.title}
                onClick={() => onPick(b.slug)}
                className="rounded-[22%] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-primary"
              >
                <LogoTile value={b.slug} className="aspect-square w-full" />
              </button>
            ))}
            {!brands.length && (
              <p className="col-span-6 py-2 text-center text-sm text-muted-foreground">
                {glyphs.length ? 'No brand logo matches.' : 'No match. Upload your logo instead.'}
              </p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
