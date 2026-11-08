import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { type BrandKit, BrandKitData, parseKitData } from '@/features/brand/kit'
import { mockAllowed } from './ai.server'
import { createDb, schema } from './db'
import { HttpError, requireActor, requireEditor } from './guard'
import { uid } from './util'

async function ownKit(workspaceId: string, id: string) {
  const k = await createDb(env.DB)
    .select()
    .from(schema.brandKit)
    .where(and(eq(schema.brandKit.id, id), eq(schema.brandKit.workspaceId, workspaceId)))
    .get()
  if (!k) throw new HttpError(404, 'Brand kit not found')
  return k
}

export const listBrandKits = createServerFn({ method: 'GET' }).handler(async (): Promise<BrandKit[]> => {
  const { workspaceId } = await requireActor()
  const rows = await createDb(env.DB)
    .select()
    .from(schema.brandKit)
    .where(eq(schema.brandKit.workspaceId, workspaceId))
    .orderBy(asc(schema.brandKit.createdAt))
  return rows.map((r) => ({ id: r.id, name: r.name, data: parseKitData(r.data), updatedAt: r.updatedAt.getTime() }))
})

export const createBrandKit = createServerFn({ method: 'POST' })
  .validator(z.object({ name: z.string().trim().min(1).max(60), data: BrandKitData.partial().optional() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    const id = uid()
    const kit = BrandKitData.parse(data.data ?? {})
    await createDb(env.DB)
      .insert(schema.brandKit)
      .values({ id, workspaceId, name: data.name, data: JSON.stringify(kit) })
    return { id }
  })

export const updateBrandKit = createServerFn({ method: 'POST' })
  .validator(
    z.object({ id: z.string(), name: z.string().trim().min(1).max(60).optional(), data: BrandKitData.optional() }),
  )
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await ownKit(workspaceId, data.id)
    await createDb(env.DB)
      .update(schema.brandKit)
      .set({
        ...(data.name ? { name: data.name } : {}),
        ...(data.data ? { data: JSON.stringify(data.data) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.brandKit.id, data.id))
  })

export const deleteBrandKit = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await ownKit(workspaceId, data.id)
    const db = createDb(env.DB)
    // Projects using it keep their videos and simply have no brand kit any more.
    await db.update(schema.folder).set({ brandKitId: null }).where(eq(schema.folder.brandKitId, data.id))
    await db.delete(schema.brandKit).where(eq(schema.brandKit.id, data.id))
  })

// ── Import from website ──────────────────────────────────────────
const MAX_HTML = 1_500_000
const MAX_CSS = 600_000
const MAX_LOGO = 1_500_000

/** Refuse obviously internal targets (the worker shouldn't be a proxy into private networks). */
function assertPublicUrl(u: URL) {
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new HttpError(400, 'Use an http(s) address')
  const h = u.hostname.toLowerCase()
  const local =
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^169\.254\./.test(h) ||
    h === '0.0.0.0' ||
    h.startsWith('[')
  // Local addresses are allowed only on dev/test servers (to test against a fixture page).
  if (local && !mockAllowed()) throw new HttpError(400, 'That address is not reachable from here')
}

async function fetchCapped(url: URL, max: number, accept: string) {
  const res = await fetch(url, {
    headers: { accept, 'user-agent': 'FrameloomBrandImporter/1.0' },
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new HttpError(502, `The site answered ${res.status}`)
  const len = Number(res.headers.get('content-length') ?? 0)
  if (len > max) throw new HttpError(413, 'That page is too large')
  const buf = await res.arrayBuffer()
  if (buf.byteLength > max) throw new HttpError(413, 'That page is too large')
  return { buf, type: res.headers.get('content-type') ?? '', url: new URL(res.url || url.toString()) }
}

const attr = (tag: string, name: string) =>
  new RegExp(`${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag)?.[1]?.trim() ?? null

function metaContent(html: string, key: string) {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0]
    if ((attr(tag, 'name') ?? attr(tag, 'property'))?.toLowerCase() === key) return attr(tag, 'content')
  }
  return null
}

function normHex(h: string) {
  let x = h.replace('#', '').toLowerCase()
  if (x.length === 3)
    x = x
      .split('')
      .map((c) => c + c)
      .join('')
  return x.length === 6 ? `#${x}` : null
}

/** Saturation/lightness so we can prefer brand-like colours over greys. */
function hsl(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const s = max === min ? 0 : l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min)
  return { s, l }
}

/** Most-used brand-like colours in the page and its main stylesheets. */
export function pickColors(css: string, themeColor: string | null) {
  const counts = new Map<string, number>()
  for (const m of css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const h = normHex(m[0])
    if (h) counts.set(h, (counts.get(h) ?? 0) + 1)
  }
  for (const m of css.matchAll(/rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/gi)) {
    const h = `#${[m[1], m[2], m[3]].map((v) => Math.min(255, Number(v)).toString(16).padStart(2, '0')).join('')}`
    counts.set(h, (counts.get(h) ?? 0) + 1)
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h)
  const vivid = ranked.filter((h) => {
    const { s, l } = hsl(h)
    return s > 0.35 && l > 0.15 && l < 0.85
  })
  const dark = ranked.find((h) => hsl(h).l < 0.18)
  const out: string[] = []
  const theme = themeColor ? normHex(themeColor) : null
  if (theme) out.push(theme)
  for (const h of vivid) if (!out.includes(h) && out.length < 5) out.push(h)
  if (dark && !out.includes(dark)) out.push(dark)
  return out.slice(0, 6)
}

export const importBrandFromWebsite = createServerFn({ method: 'POST' })
  .validator(z.object({ url: z.string().trim().min(3).max(300) }))
  .handler(async ({ data }) => {
    await requireEditor()
    let url: URL
    try {
      url = new URL(/^https?:\/\//i.test(data.url) ? data.url : `https://${data.url}`)
    } catch {
      throw new HttpError(400, 'That doesn’t look like a web address')
    }
    assertPublicUrl(url)
    const page = await fetchCapped(url, MAX_HTML, 'text/html')
    const html = new TextDecoder().decode(page.buf)
    const base = page.url

    const name =
      metaContent(html, 'og:site_name') ??
      /<title[^>]*>([^<]{1,120})<\/title>/i
        .exec(html)?.[1]
        ?.split(/[|–—-]/)[0]
        ?.trim() ??
      base.hostname.replace(/^www\./, '')
    const description = metaContent(html, 'description') ?? metaContent(html, 'og:description') ?? ''

    let css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n')
    css += [...html.matchAll(/style\s*=\s*"([^"]*)"/gi)].map((m) => m[1]).join(';')
    const sheets = [...html.matchAll(/<link\b[^>]*>/gi)]
      .map((m) => m[0])
      .filter((t) => /rel\s*=\s*["'][^"']*stylesheet/i.test(t))
      .map((t) => attr(t, 'href'))
      .filter((h): h is string => !!h)
      .slice(0, 2)
    for (const href of sheets) {
      try {
        const u = new URL(href, base)
        assertPublicUrl(u)
        css += new TextDecoder().decode((await fetchCapped(u, MAX_CSS, 'text/css')).buf)
      } catch {
        // A missing stylesheet just means fewer colours.
      }
    }
    const colors = pickColors(css, metaContent(html, 'theme-color'))

    // Logo: prefer square raster icons; og:image is a last resort.
    const icons = [...html.matchAll(/<link\b[^>]*>/gi)]
      .map((m) => m[0])
      .filter((t) => /rel\s*=\s*["'][^"']*(apple-touch-icon|icon)/i.test(t))
      .map((t) => ({ href: attr(t, 'href'), apple: /apple-touch-icon/i.test(t), sizes: attr(t, 'sizes') ?? '' }))
      .filter((i): i is { href: string; apple: boolean; sizes: string } => !!i.href && !/\.svg(\?|$)/i.test(i.href))
      .sort(
        (a, b) =>
          Number(b.apple) - Number(a.apple) ||
          (Number.parseInt(b.sizes, 10) || 0) - (Number.parseInt(a.sizes, 10) || 0),
      )
    const candidates = [...icons.map((i) => i.href), metaContent(html, 'og:image')].filter((x): x is string => !!x)
    let logo: { dataUrl: string; name: string; mime: string } | null = null
    for (const href of candidates.slice(0, 3)) {
      try {
        const u = new URL(href, base)
        assertPublicUrl(u)
        const img = await fetchCapped(u, MAX_LOGO, 'image/png,image/jpeg,image/webp,image/*')
        const mime = img.type.split(';')[0]!.trim()
        if (!/^image\/(png|jpeg|webp|gif)$/.test(mime)) continue
        const bytes = new Uint8Array(img.buf)
        let bin = ''
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
        logo = {
          dataUrl: `data:${mime};base64,${btoa(bin)}`,
          name: `${name.replace(/[^\w-]+/g, '-').toLowerCase() || 'brand'}-logo.${mime.split('/')[1]}`,
          mime,
        }
        break
      } catch {
        // Try the next candidate.
      }
    }
    return { name: name.slice(0, 60), colors, description: description.slice(0, 500), logo, website: base.origin }
  })
