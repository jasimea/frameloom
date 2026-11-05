import { findClip, formatTime, setCaptionText, setSpeed, updateClip } from '@frameloom/engine'
import { type Clip, US } from '@frameloom/schema'
import { AlignCenter, AlignLeft, AlignRight, Copy, RotateCcw, Scissors, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { BRAND_FONTS } from '@/features/brand/kit'
import { cn } from '@/lib/utils'
import { useDoc, useEditor, useUI } from '../context'
import {
  AnimationFields,
  BlendField,
  EnvelopeNote,
  FramingFields,
  MaskFields,
  StickerFields,
  TransformFields,
} from './clip-creative'
import { MotionFields } from './motion-fields'
import { Section, Slider } from './ui'

type Patch = Parameters<typeof updateClip>[2]

export function ClipPanel() {
  const ed = useEditor()
  const { doc } = useDoc()
  const selection = useUI((s) => s.selection)
  const found = selection[0] ? findClip(doc, selection[0]) : null
  if (!found) {
    return (
      <div className="flex flex-col gap-2 p-4 text-sm text-muted-foreground">
        <h2 className="text-base font-semibold text-foreground">Clip</h2>
        Select a clip on the timeline to edit it.
      </div>
    )
  }
  const clip = found.clip
  const id = clip.id
  const preview = (patch: Patch) => ed.history.preview((d) => updateClip(d, id, patch))
  const commit = (label: string, patch: Patch) => ed.history.apply(label, (d) => updateClip(d, id, patch))
  const asset = clip.type === 'media' ? doc.assets[clip.assetId] : null
  const W = doc.canvas.width
  const H = doc.canvas.height

  return (
    <div className="flex flex-col gap-6 p-4" data-testid="clip-panel">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">
            {clip.type === 'text'
              ? 'Text'
              : clip.type === 'caption'
                ? 'Caption'
                : clip.type === 'sticker'
                  ? 'Sticker'
                  : clip.type === 'motion'
                    ? 'Graphic'
                    : asset?.name}
          </span>
          <span className="text-xs text-muted-foreground">
            {formatTime(clip.start, true)} – {formatTime(clip.start + clip.duration, true)}
          </span>
        </div>
        <Button variant="ghost" size="icon-xs" aria-label="Close clip settings" onClick={() => ed.select([])}>
          <X />
        </Button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Button variant="outline" size="sm" onClick={() => ed.split()}>
          <Scissors />
          Split
        </Button>
        <Button variant="outline" size="sm" onClick={() => ed.duplicateSelection()}>
          <Copy />
          Copy
        </Button>
        <Button variant="outline" size="sm" onClick={() => ed.deleteSelection()} className="text-destructive">
          <Trash2 />
          Delete
        </Button>
      </div>

      {clip.type === 'text' && <TextFields clip={clip} preview={preview} commit={commit} />}
      {clip.type === 'caption' && <CaptionFields clip={clip} />}
      {clip.type === 'sticker' && <StickerFields clip={clip} />}
      {clip.type === 'motion' && <MotionFields clip={clip} />}

      <Separator />
      {clip.type !== 'caption' && <TransformFields clip={clip} />}
      {clip.type !== 'caption' && asset?.kind !== 'audio' && (
        <>
          <Separator />
          <AnimationFields clip={clip} />
        </>
      )}
      {clip.type === 'caption' && (
        <Section title="Transform">
          <Slider
            label="Position X"
            min={-W}
            max={W}
            value={Math.round(clip.transform.x)}
            onPreview={(x) => preview({ transform: { x } })}
            onCommit={(x) => commit('Move', { transform: { x } })}
          />
          <Slider
            label="Position Y"
            min={-H}
            max={H}
            value={Math.round(clip.transform.y)}
            onPreview={(y) => preview({ transform: { y } })}
            onCommit={(y) => commit('Move', { transform: { y } })}
          />
          <Slider
            label="Scale"
            min={10}
            max={400}
            value={Math.round(clip.transform.scale * 100)}
            format={(v) => `${v}%`}
            onPreview={(v) => preview({ transform: { scale: v / 100 } })}
            onCommit={(v) => commit('Scale', { transform: { scale: v / 100 } })}
          />
          <Slider
            label="Rotation"
            min={-180}
            max={180}
            value={Math.round(clip.transform.rotation)}
            format={(v) => `${v}°`}
            onPreview={(rotation) => preview({ transform: { rotation } })}
            onCommit={(rotation) => commit('Rotate', { transform: { rotation } })}
          />
          <Slider
            label="Opacity"
            min={0}
            max={100}
            value={Math.round(clip.transform.opacity * 100)}
            format={(v) => `${v}%`}
            onPreview={(v) => preview({ transform: { opacity: v / 100 } })}
            onCommit={(v) => commit('Opacity', { transform: { opacity: v / 100 } })}
          />
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => commit('Reset transform', { transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 } })}
          >
            <RotateCcw />
            Reset
          </Button>
        </Section>
      )}

      {clip.type === 'media' && (
        <>
          <Separator />
          <Section title="Speed">
            <div className="grid grid-cols-4 gap-1.5">
              {[0.5, 1, 1.5, 2].map((s) => (
                <Button
                  key={s}
                  variant="outline"
                  size="xs"
                  className={cn(clip.speed === s && 'border-primary/50 bg-primary/10 text-primary-text')}
                  onClick={() => ed.history.apply(`Speed ${s}×`, (d) => setSpeed(d, id, s))}
                >
                  {s}×
                </Button>
              ))}
            </div>
            <Slider
              label="Custom"
              min={10}
              max={400}
              step={5}
              value={Math.round(clip.speed * 100)}
              format={(v) => `${(v / 100).toFixed(2)}×`}
              onPreview={(v) => ed.history.preview((d) => setSpeed(d, id, v / 100))}
              onCommit={(v) => ed.history.apply('Speed', (d) => setSpeed(d, id, v / 100))}
            />
          </Section>
          {asset?.hasAudio && (
            <>
              <Separator />
              <Section title="Audio">
                <Slider
                  label="Volume"
                  min={0}
                  max={200}
                  value={Math.round(clip.volume * 100)}
                  format={(v) => `${v}%`}
                  onPreview={(v) => preview({ volume: v / 100 })}
                  onCommit={(v) => commit('Volume', { volume: v / 100 })}
                />
                <EnvelopeNote clip={clip} />
                <div className="flex items-center justify-between text-sm">
                  <Label htmlFor="mute">Mute clip</Label>
                  <Switch
                    id="mute"
                    checked={clip.muted}
                    onCheckedChange={(muted) => commit(muted ? 'Mute' : 'Unmute', { muted })}
                  />
                </div>
              </Section>
            </>
          )}
          {asset?.kind !== 'audio' && (
            <>
              <Separator />
              <Section title="Adjust">
                {(['brightness', 'contrast', 'saturation'] as const).map((k) => (
                  <Slider
                    key={k}
                    label={k[0]!.toUpperCase() + k.slice(1)}
                    min={-100}
                    max={100}
                    value={clip.adjust[k]}
                    format={(v) => (v > 0 ? `+${v}` : String(v))}
                    onPreview={(v) => preview({ adjust: { [k]: v } })}
                    onCommit={(v) => commit(`Adjust ${k}`, { adjust: { [k]: v } })}
                  />
                ))}
              </Section>
              <Separator />
              <FramingFields clip={clip} />
              <Separator />
              <MaskFields clip={clip} />
              <Separator />
              <Section title="Compositing">
                <BlendField clip={clip} />
              </Section>
            </>
          )}
        </>
      )}

      {(clip.type === 'text' || clip.type === 'sticker' || clip.type === 'motion') && (
        <>
          <Separator />
          <Section title="Compositing">
            <BlendField clip={clip} />
          </Section>
        </>
      )}
      <Separator />
      <FadeFields clip={clip} preview={preview} commit={commit} />
    </div>
  )
}

function FadeFields({
  clip,
  preview,
  commit,
}: {
  clip: Clip
  preview: (p: Patch) => void
  commit: (l: string, p: Patch) => void
}) {
  const max = Math.max(0, Math.floor((clip.duration / US) * 10) / 2)
  return (
    <Section title="Fade">
      <Slider
        label="Fade in"
        min={0}
        max={Math.round(max * 10)}
        value={Math.round((clip.fadeIn / US) * 10)}
        format={(v) => `${(v / 10).toFixed(1)}s`}
        onPreview={(v) => preview({ fadeIn: Math.round((v / 10) * US) })}
        onCommit={(v) => commit('Fade in', { fadeIn: Math.round((v / 10) * US) })}
      />
      <Slider
        label="Fade out"
        min={0}
        max={Math.round(max * 10)}
        value={Math.round((clip.fadeOut / US) * 10)}
        format={(v) => `${(v / 10).toFixed(1)}s`}
        onPreview={(v) => preview({ fadeOut: Math.round((v / 10) * US) })}
        onCommit={(v) => commit('Fade out', { fadeOut: Math.round((v / 10) * US) })}
      />
    </Section>
  )
}

function CaptionFields({ clip }: { clip: Extract<Clip, { type: 'caption' }> }) {
  const ed = useEditor()
  const current = clip.words.map((w) => w.text).join(' ')
  const [text, setText] = useState(current)
  useEffect(() => setText(current), [current])
  return (
    <div className="grid gap-2">
      <Label htmlFor="caption-text">Caption text</Label>
      <Textarea
        id="caption-text"
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() =>
          text.trim() && text !== current && ed.history.apply('Edit caption', (d) => setCaptionText(d, clip.id, text))
        }
      />
      <Button
        variant="link"
        size="sm"
        className="self-start px-0"
        onClick={() => ed.ui.setState({ panel: 'captions' })}
      >
        Change style for all captions
      </Button>
    </div>
  )
}

const SWATCHES = ['#ffffff', '#0a0a0a', '#facc15', '#f97316', '#4ade80', '#60a5fa', '#f472b6']

function TextFields({
  clip,
  preview,
  commit,
}: {
  clip: Extract<Clip, { type: 'text' }>
  preview: (p: Patch) => void
  commit: (l: string, p: Patch) => void
}) {
  const [text, setText] = useState(clip.text)
  useEffect(() => setText(clip.text), [clip.text])
  const s = clip.style
  const { doc } = useDoc()
  const brandColors = (doc.brand?.colors ?? []).filter((c) => !SWATCHES.includes(c))
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="clip-text">Text</Label>
        <Textarea
          id="clip-text"
          rows={3}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            preview({ text: e.target.value })
          }}
          onBlur={() => text !== clip.text || commit('Edit text', { text })}
        />
      </div>
      <Section title="Style">
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <Label className="text-sm font-normal">Font</Label>
          <Select value={s.fontFamily} onValueChange={(fontFamily) => commit('Font', { style: { fontFamily } })}>
            <SelectTrigger size="sm" className="w-full" aria-label="Font">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[...new Set([s.fontFamily, ...BRAND_FONTS])].map((f) => (
                <SelectItem key={f} value={f} style={{ fontFamily: f }}>
                  {f.replace(' Variable', '')}
                  {doc.brand && (f === doc.brand.headingFont || f === doc.brand.bodyFont) ? ' · brand' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Slider
          label="Size"
          min={12}
          max={300}
          value={s.fontSize}
          format={(v) => `${v}px`}
          onPreview={(fontSize) => preview({ style: { fontSize } })}
          onCommit={(fontSize) => commit('Text size', { style: { fontSize } })}
        />
        <div className="flex items-center gap-2">
          {[400, 600, 800].map((w) => (
            <Button
              key={w}
              variant="outline"
              size="xs"
              className={cn('flex-1', s.fontWeight === w && 'border-primary/50 bg-primary/10 text-primary-text')}
              onClick={() => commit('Text weight', { style: { fontWeight: w } })}
            >
              {w === 400 ? 'Regular' : w === 600 ? 'Semibold' : 'Bold'}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {(['left', 'center', 'right'] as const).map((a) => {
            const Icon = a === 'left' ? AlignLeft : a === 'center' ? AlignCenter : AlignRight
            return (
              <Button
                key={a}
                variant="outline"
                size="icon-sm"
                aria-label={`Align ${a}`}
                aria-pressed={s.align === a}
                className={cn(s.align === a && 'border-primary/50 bg-primary/10 text-primary-text')}
                onClick={() => commit('Align text', { style: { align: a } })}
              >
                <Icon />
              </Button>
            )
          })}
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-sm">Color</span>
          <div className="flex flex-wrap items-center gap-2">
            {[...brandColors, ...SWATCHES].map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Text color ${c}`}
                onClick={() => commit('Text color', { style: { color: c } })}
                className={cn(
                  'size-7 rounded-full border',
                  s.color === c && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
                )}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-sm">Highlight box</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="No box"
              onClick={() => commit('Text box', { style: { background: null } })}
              className={cn(
                'size-7 rounded-full border bg-[linear-gradient(135deg,transparent_45%,#ef4444_45%_55%,transparent_55%)]',
                !s.background && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
              )}
            />
            {['#000000', '#facc15', '#f97316', '#ffffff'].map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Box color ${c}`}
                onClick={() =>
                  commit('Text box', { style: { background: c, color: c === '#000000' ? '#ffffff' : '#0a0a0a' } })
                }
                className={cn(
                  'size-7 rounded-full border',
                  s.background === c && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
                )}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between text-sm">
          <Label htmlFor="upper">Uppercase</Label>
          <Switch
            id="upper"
            checked={s.uppercase}
            onCheckedChange={(uppercase) => commit('Uppercase', { style: { uppercase } })}
          />
        </div>
        <div className="flex items-center justify-between text-sm">
          <Label htmlFor="outline">Outline</Label>
          <Switch
            id="outline"
            checked={!!s.strokeColor && s.strokeWidth > 0}
            onCheckedChange={(on) =>
              commit('Outline', {
                style: on
                  ? { strokeColor: '#000000', strokeWidth: Math.max(2, Math.round(s.fontSize / 18)) }
                  : { strokeColor: null, strokeWidth: 0 },
              })
            }
          />
        </div>
      </Section>
    </>
  )
}
