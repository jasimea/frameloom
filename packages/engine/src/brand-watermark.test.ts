import { type Asset, emptyProject, type Project, US } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { addAsset, deleteClips, insertAsset } from './commands'
import { applyBrand, BRAND_WATERMARK, syncBrandWatermark } from './creative'
import { History } from './history'

const logo: Asset = {
  id: 'ast_logo',
  kind: 'image',
  name: 'logo.png',
  mime: 'image/png',
  size: 1,
  duration: 5 * US,
  width: 400,
  height: 200,
  hasAudio: false,
  hasVideo: false,
}
const clip: Asset = {
  ...logo,
  id: 'ast_clip',
  kind: 'video',
  name: 'a.mp4',
  mime: 'video/mp4',
  duration: 4 * US,
  width: 1920,
  height: 1080,
  hasVideo: true,
}
const marks = (p: Project) => p.tracks.flatMap((t) => t.clips.filter((c) => c.name === BRAND_WATERMARK))

function brandedBlank() {
  const p = emptyProject('p', 'T', '9:16')
  addAsset(p, logo)
  addAsset(p, clip)
  applyBrand(p, {
    kitId: 'k',
    name: 'HR',
    colors: ['#123456'],
    headingFont: 'Inter',
    bodyFont: 'Inter',
    logo: { assetId: logo.id, position: 'top-right', opacity: 0.8, size: 0.15 },
  })
  const h = new History(p)
  h.normalize = (d, before) => void syncBrandWatermark(d as Project, before)
  return h
}

describe('brand watermark', () => {
  it('a blank branded video remembers the logo and shows it once there is something to cover', () => {
    const h = brandedBlank()
    expect(h.doc.brand?.logo?.assetId).toBe(logo.id)
    expect(marks(h.doc)).toHaveLength(0)
    h.apply('Add clip', (d) => void insertAsset(d as Project, clip.id, {}))
    expect(marks(h.doc)).toHaveLength(1)
    expect(marks(h.doc)[0]!.duration).toBe(4 * US)
    // It grows with the video, in the same undo step as the edit.
    h.apply('Add another', (d) => void insertAsset(d as Project, clip.id, {}))
    expect(marks(h.doc)[0]!.duration).toBe(8 * US)
    h.undo()
    expect(marks(h.doc)[0]!.duration).toBe(4 * US)
  })

  it('stops adding it once the user deletes it', () => {
    const h = brandedBlank()
    h.apply('Add clip', (d) => void insertAsset(d as Project, clip.id, {}))
    const id = marks(h.doc)[0]!.id
    h.apply('Delete', (d) => deleteClips(d as Project, [id]))
    expect(marks(h.doc)).toHaveLength(0)
    expect(h.doc.brand?.logo).toBeNull()
    h.apply('Add another', (d) => void insertAsset(d as Project, clip.id, {}))
    expect(marks(h.doc)).toHaveLength(0)
  })
})
