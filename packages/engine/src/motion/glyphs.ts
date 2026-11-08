import type { Ctx2D } from '../render'
import { GLYPH_ALIASES, GLYPH_PATHS } from './glyphs.data'

/**
 * General-purpose icons for any topic (people, money, time, health, learning…), referenced as
 * "icon:<name>". Names are Lucide's ("graduation-cap", "heart-pulse"); a loose name ("graduation",
 * "money", "team") resolves to the closest icon, so an AI or a user never gets a blank.
 */
export const GLYPH_NAMES = Object.keys(GLYPH_PATHS)

/** Everyday words → the icon people expect (only where the name alone would not find it). */
const SYNONYMS: Record<string, string> = {
  money: 'banknote',
  cash: 'banknote',
  price: 'tag',
  cost: 'dollar-sign',
  salary: 'banknote',
  pay: 'credit-card',
  payment: 'credit-card',
  team: 'users',
  people: 'users',
  staff: 'users',
  employees: 'users',
  employee: 'user',
  person: 'user',
  hr: 'users',
  hire: 'user-plus',
  hiring: 'user-plus',
  recruit: 'user-plus',
  onboarding: 'hand-helping',
  welcome: 'hand',
  learn: 'graduation-cap',
  learning: 'graduation-cap',
  training: 'graduation-cap',
  education: 'graduation-cap',
  school: 'school',
  course: 'book-open',
  study: 'book-open',
  time: 'clock',
  fast: 'zap',
  speed: 'gauge',
  quick: 'zap',
  health: 'heart-pulse',
  fitness: 'dumbbell',
  workout: 'dumbbell',
  exercise: 'dumbbell',
  gym: 'dumbbell',
  run: 'footprints',
  food: 'utensils',
  eat: 'utensils',
  water: 'droplet',
  sleep: 'moon',
  security: 'shield-check',
  secure: 'shield-check',
  safety: 'shield-check',
  privacy: 'lock',
  growth: 'trending-up',
  grow: 'trending-up',
  increase: 'trending-up',
  decrease: 'trending-down',
  sales: 'chart-line',
  chart: 'chart-column',
  data: 'database',
  report: 'file-text',
  document: 'file-text',
  contract: 'signature',
  policy: 'scroll-text',
  rules: 'scale',
  law: 'scale',
  legal: 'scale',
  idea: 'lightbulb',
  goal: 'target',
  target: 'target',
  success: 'trophy',
  win: 'trophy',
  award: 'award',
  quality: 'badge-check',
  check: 'circle-check',
  done: 'circle-check',
  yes: 'circle-check',
  no: 'circle-x',
  warning: 'triangle-alert',
  danger: 'triangle-alert',
  error: 'circle-x',
  help: 'life-buoy',
  support: 'headset',
  call: 'phone',
  email: 'mail',
  message: 'message-circle',
  chat: 'message-circle',
  feedback: 'message-square',
  meeting: 'calendar',
  schedule: 'calendar',
  date: 'calendar',
  event: 'calendar',
  location: 'map-pin',
  place: 'map-pin',
  travel: 'plane',
  home: 'house',
  house: 'house',
  office: 'building-2',
  company: 'building-2',
  business: 'briefcase',
  work: 'briefcase',
  job: 'briefcase',
  career: 'briefcase',
  shop: 'shopping-bag',
  store: 'store',
  buy: 'shopping-cart',
  cart: 'shopping-cart',
  gift: 'gift',
  love: 'heart',
  like: 'thumbs-up',
  happy: 'smile',
  star: 'star',
  rating: 'star',
  settings: 'settings',
  tool: 'wrench',
  tools: 'wrench',
  build: 'hammer',
  ai: 'sparkles',
  magic: 'sparkles',
  automation: 'bot',
  robot: 'bot',
  computer: 'monitor',
  laptop: 'laptop',
  phone: 'smartphone',
  mobile: 'smartphone',
  app: 'smartphone',
  internet: 'globe',
  web: 'globe',
  world: 'globe',
  global: 'globe',
  cloud: 'cloud',
  search: 'search',
  find: 'search',
  video: 'video',
  camera: 'camera',
  photo: 'image',
  music: 'music',
  sound: 'volume-2',
  energy: 'zap',
  power: 'zap',
  eco: 'leaf',
  nature: 'leaf',
  plant: 'sprout',
  sun: 'sun',
  weather: 'cloud-sun',
  car: 'car',
  delivery: 'truck',
  shipping: 'truck',
  package: 'package',
  box: 'package',
  key: 'key-round',
  password: 'key-round',
  lock: 'lock',
  unlock: 'lock-open',
  calendar: 'calendar',
  clock: 'clock',
  deadline: 'alarm-clock',
  notification: 'bell',
  alert: 'bell',
  doctor: 'stethoscope',
  medicine: 'pill',
  hospital: 'hospital',
  baby: 'baby',
  family: 'users',
  child: 'baby',
  pet: 'paw-print',
  dog: 'dog',
  cat: 'cat',
  coffee: 'coffee',
  book: 'book-open',
  read: 'book-open',
  write: 'pencil',
  edit: 'pencil',
  plan: 'clipboard-list',
  list: 'list-checks',
  task: 'list-checks',
  tasks: 'list-checks',
  checklist: 'list-checks',
  question: 'circle-help',
  answer: 'message-square',
  share: 'share-2',
  link: 'link',
  connect: 'plug',
  network: 'network',
  community: 'users',
  handshake: 'handshake',
  deal: 'handshake',
  partner: 'handshake',
  agreement: 'handshake',
  start: 'rocket',
  launch: 'rocket',
  new: 'sparkles',
  save: 'piggy-bank',
  saving: 'piggy-bank',
  savings: 'piggy-bank',
  invest: 'trending-up',
  bank: 'landmark',
  government: 'landmark',
  percent: 'percent',
  discount: 'percent',
  sale: 'tag',
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/^icon:/, '')
    .replace(/[_\s]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
const singular = (w: string) => w.replace(/(?<=...)(ies)$/, 'y').replace(/(?<=...)s$/, '')

const cache = new Map<string, string | null>()

/** The icon a (possibly loose) name means, or null when nothing is close. */
export function resolveGlyph(name: string): string | null {
  const key = norm(name)
  if (!key) return null
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  let found: string | null = null
  // A current name or a former one; synonyms may point at either.
  const direct = (n: string | undefined) => (!n ? null : GLYPH_PATHS[n] ? n : (GLYPH_ALIASES[n] ?? null))
  found = direct(key) ?? direct(SYNONYMS[key]) ?? direct(singular(key)) ?? direct(SYNONYMS[singular(key)])
  if (!found) {
    // Word overlap: every word of the request counts; a shorter icon name wins ties (the plain one).
    const words = key.split('-').map(singular)
    let best = 0
    for (const n of GLYPH_NAMES) {
      const parts = n.split('-')
      let score = 0
      for (const w of words) if (parts.includes(w) || parts.map(singular).includes(w)) score += 1
      if (!score) continue
      const s = score - parts.length * 0.01
      if (s > best) {
        best = s
        found = n
      }
    }
    if (!found) for (const w of words) found ??= direct(SYNONYMS[w])
  }
  cache.set(key, found)
  return found
}

/** Is this an icon reference ("icon:<name>")? */
export const isGlyphRef = (ref: string) => ref.startsWith('icon:')

const paths = new Map<string, Path2D>()

/** Draw an icon centred at (cx, cy), `size` across, as a round-capped stroke. False if unknown. */
export function drawGlyph(ctx: Ctx2D, name: string, cx: number, cy: number, size: number, color: string): boolean {
  const n = resolveGlyph(name)
  if (!n) return false
  let p = paths.get(n)
  if (!p) {
    p = new Path2D(GLYPH_PATHS[n])
    paths.set(n, p)
  }
  const k = size / 24
  ctx.save()
  ctx.translate(cx - 12 * k, cy - 12 * k)
  ctx.scale(k, k)
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.stroke(p)
  ctx.restore()
  return true
}

/** A short list of icon names for AI prompts (the common ones, by theme). */
export const GLYPH_EXAMPLES =
  'users, user-plus, briefcase, building-2, graduation-cap, book-open, clock, calendar, alarm-clock, heart-pulse, dumbbell, utensils, shield-check, lock, banknote, credit-card, piggy-bank, trending-up, chart-column, target, trophy, lightbulb, rocket, sparkles, zap, globe, map-pin, house, phone, mail, message-circle, bell, file-text, clipboard-list, list-checks, circle-check, triangle-alert, handshake, smile, star, thumbs-up, leaf, truck, package, shopping-cart, tag, gift, wrench, settings, laptop, smartphone, camera, video, music, coffee, plane, car, stethoscope, scale, headset'

/** The SVG path of an icon (for UI previews), or null. */
export function glyphPath(name: string): string | null {
  const n = resolveGlyph(name)
  return n ? (GLYPH_PATHS[n] ?? null) : null
}

/** Icon names matching a search (name words first), at most `max`. */
export function searchGlyphs(q: string, max = 48): string[] {
  const needle = q.trim().toLowerCase().replace(/\s+/g, '-')
  if (!needle) return GLYPH_EXAMPLES.split(', ').slice(0, max)
  const starts = GLYPH_NAMES.filter((n) => n.startsWith(needle) || n.split('-').some((p) => p.startsWith(needle)))
  const has = GLYPH_NAMES.filter((n) => !starts.includes(n) && n.includes(needle))
  const out = [...starts, ...has]
  const best = resolveGlyph(q)
  if (best && !out.includes(best)) out.unshift(best)
  return out.slice(0, max)
}
