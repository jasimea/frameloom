import { type Asset, emptyProject, parseProject, US } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import {
  addAsset,
  addText,
  deleteClips,
  duplicateClip,
  insertAsset,
  moveClip,
  setAspect,
  setSpeed,
  splitAt,
  trimEnd,
  trimStart,
  updateClip,
} from './commands'
import { History } from './history'
import { containSize, wrapLines } from './render'
import { audibleClips, findClip, projectDuration, snapPoints, snapTime, sourceTimeAt, visualClipsAt } from './timeline'

const video = (id: string, seconds: number, audio = true): Asset => ({
  id,
  kind: 'video',
  name: `${id}.mp4`,
  mime: 'video/mp4',
  size: 1000,
  duration: seconds * US,
  width: 1920,
  height: 1080,
  hasAudio: audio,
  hasVideo: true,
})
const music: Asset = { ...video('song', 30), kind: 'audio', hasVideo: false, width: 0, height: 0 }

function setup() {
  const h = new History(emptyProject('p1', 'Test'))
  h.apply('assets', (d) => {
    addAsset(d, video('a', 10))
    addAsset(d, video('b', 5, false))
    addAsset(d, music)
  })
  return h
}

const main = (h: History) => h.doc.tracks.find((t) => t.kind === 'video')!

describe('insertAsset', () => {
  it('appends video clips to the main track back to back', () => {
    const h = setup()
    h.apply('add', (d) => {
      insertAsset(d, 'a')
      insertAsset(d, 'b')
    })
    const clips = main(h).clips
    expect(clips.map((c) => [c.start, c.duration])).toEqual([
      [0, 10 * US],
      [10 * US, 5 * US],
    ])
    expect(projectDuration(h.doc)).toBe(15 * US)
  })

  it('puts audio on an audio track at the requested time', () => {
    const h = setup()
    const id = h.apply('add', (d) => insertAsset(d, 'song', { at: 2 * US }))
    const f = findClip(h.doc, id)!
    expect(f.track.kind).toBe('audio')
    expect(f.clip.start).toBe(2 * US)
  })

  it('creates an overlay track when the main track is busy at that time', () => {
    const h = setup()
    h.apply('add', (d) => insertAsset(d, 'a'))
    const id = h.apply('overlay', (d) => insertAsset(d, 'b', { at: 2 * US }))
    expect(findClip(h.doc, id)!.track.kind).toBe('overlay')
  })
})

describe('editing', () => {
  it('splits at the playhead and keeps source continuity', () => {
    const h = setup()
    h.apply('add', (d) => insertAsset(d, 'a'))
    const [rightId] = h.apply('split', (d) => splitAt(d, 4 * US))
    const [left, right] = main(h).clips
    expect(left!.duration).toBe(4 * US)
    expect(right!.id).toBe(rightId)
    expect(right!.start).toBe(4 * US)
    expect(right!.type === 'media' && right!.inPoint).toBe(4 * US)
  })

  it('ripple delete closes the gap', () => {
    const h = setup()
    h.apply('add', (d) => {
      insertAsset(d, 'a')
      insertAsset(d, 'b')
    })
    const first = main(h).clips[0]!.id
    h.apply('delete', (d) => deleteClips(d, [first], true))
    expect(main(h).clips).toHaveLength(1)
    expect(main(h).clips[0]!.start).toBe(0)
  })

  it('trims within source limits', () => {
    const h = setup()
    const id = h.apply('add', (d) => insertAsset(d, 'a'))
    h.apply('trim start', (d) => trimStart(d, id, 2 * US))
    let c = findClip(h.doc, id)!.clip
    expect(c.start).toBe(2 * US)
    expect(c.type === 'media' && c.inPoint).toBe(2 * US)
    // Cannot extend before the source start.
    h.apply('trim start back', (d) => trimStart(d, id, 0))
    c = findClip(h.doc, id)!.clip
    expect(c.start).toBe(0)
    expect(c.type === 'media' && c.inPoint).toBe(0)
    // Cannot extend past the source end.
    h.apply('trim end', (d) => trimEnd(d, id, 50 * US))
    expect(findClip(h.doc, id)!.clip.duration).toBe(10 * US)
  })

  it('refuses to move a clip onto another clip', () => {
    const h = setup()
    h.apply('add', (d) => {
      insertAsset(d, 'a')
      insertAsset(d, 'b')
    })
    const b = main(h).clips[1]!.id
    const ok = h.apply('move', (d) => moveClip(d, b, 3 * US))
    expect(ok).toBe(false)
    expect(findClip(h.doc, b)!.clip.start).toBe(10 * US)
    expect(h.apply('move', (d) => moveClip(d, b, 12 * US))).toBe(true)
  })

  it('speed changes duration and source mapping', () => {
    const h = setup()
    const id = h.apply('add', (d) => insertAsset(d, 'a'))
    h.apply('speed', (d) => setSpeed(d, id, 2))
    const c = findClip(h.doc, id)!.clip
    expect(c.duration).toBe(5 * US)
    expect(c.type === 'media' && sourceTimeAt(c, 2 * US)).toBe(4 * US)
  })

  it('duplicates after the original', () => {
    const h = setup()
    const id = h.apply('add', (d) => insertAsset(d, 'b'))
    const copy = h.apply('dup', (d) => duplicateClip(d, id))!
    expect(findClip(h.doc, copy)!.clip.start).toBe(5 * US)
  })

  it('adds text and updates nested style', () => {
    const h = setup()
    const id = h.apply('text', (d) => addText(d, { text: 'Hello', at: US }))
    h.apply('style', (d) =>
      updateClip(d, id, { text: 'Hello world', style: { color: '#ff0000' }, transform: { scale: 1.5 } }),
    )
    const c = findClip(h.doc, id)!.clip
    expect(c.type === 'text' && c.text).toBe('Hello world')
    expect(c.type === 'text' && c.style.color).toBe('#ff0000')
    expect(c.transform.scale).toBe(1.5)
  })

  it('changes aspect ratio', () => {
    const h = setup()
    h.apply('aspect', (d) => setAspect(d, '16:9'))
    expect(h.doc.canvas).toMatchObject({ width: 1920, height: 1080 })
  })
})

describe('history', () => {
  it('undo and redo restore exact documents', () => {
    const h = setup()
    const before = h.doc
    h.apply('add', (d) => insertAsset(d, 'a'))
    const after = h.doc
    h.apply('split', (d) => splitAt(d, 3 * US))
    expect(main(h).clips).toHaveLength(2)
    expect(h.undo()).toBe('split')
    expect(h.doc).toEqual(after)
    h.undo()
    expect(h.doc).toEqual(before)
    h.redo()
    h.redo()
    expect(main(h).clips).toHaveLength(2)
  })

  it('preview does not create history; apply after preview does', () => {
    const h = setup()
    const id = h.apply('add', (d) => insertAsset(d, 'b'))
    h.preview((d) => {
      moveClip(d, id, 2 * US)
    })
    expect(findClip(h.doc, id)!.clip.start).toBe(2 * US)
    h.cancelPreview()
    expect(findClip(h.doc, id)!.clip.start).toBe(0)
    h.apply('move', (d) => moveClip(d, id, 3 * US))
    expect(h.getSnapshot().undoLabel).toBe('move')
  })

  it('no-op recipes do not record steps', () => {
    const h = setup()
    const rev = h.revision
    h.apply('nothing', () => {})
    expect(h.revision).toBe(rev)
  })
})

describe('timeline queries', () => {
  it('lists visual clips bottom to top and audible clips', () => {
    const h = setup()
    h.apply('add', (d) => {
      insertAsset(d, 'a')
      insertAsset(d, 'b', { at: 1 * US })
      insertAsset(d, 'song', { at: 0 })
      addText(d, { text: 'Hi', at: 0 })
    })
    const kinds = visualClipsAt(h.doc, 2 * US).map((x) => x.track.kind)
    expect(kinds).toEqual(['video', 'overlay', 'text'])
    // b has no audio; a and song do.
    expect(
      audibleClips(h.doc)
        .map((x) => x.clip.assetId)
        .sort(),
    ).toEqual(['a', 'song'])
  })

  it('snaps to nearby edges', () => {
    const h = setup()
    h.apply('add', (d) => insertAsset(d, 'b'))
    const pts = snapPoints(h.doc, new Set(), [7 * US])
    expect(snapTime(5.05 * US, pts, 0.1 * US)).toEqual({ time: 5 * US, snapped: true })
    expect(snapTime(6 * US, pts, 0.1 * US).snapped).toBe(false)
  })

  it('project survives schema round trip', () => {
    const h = setup()
    h.apply('add', (d) => {
      insertAsset(d, 'a')
      addText(d, { text: 'Title', at: 0 })
    })
    expect(parseProject(JSON.parse(JSON.stringify(h.doc)))).toEqual(h.doc)
  })
})

describe('render helpers', () => {
  it('contain-fits landscape media into a vertical canvas', () => {
    expect(containSize(1920, 1080, 1080, 1920)).toEqual({ w: 1080, h: 607.5 })
  })
  it('wraps text by measured width', () => {
    const ctx = { measureText: (s: string) => ({ width: s.length * 10 }) } as unknown as CanvasRenderingContext2D
    expect(wrapLines(ctx, 'one two three four', 90)).toEqual(['one two', 'three', 'four'])
  })
})
