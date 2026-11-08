#!/usr/bin/env node
/**
 * Build src/motion/glyphs.data.ts: general-purpose icons (Lucide, ISC licence) as one SVG path
 * string each, so motion graphics can draw an icon for any topic with Canvas2D (stroked, 24×24).
 *
 *   node packages/engine/scripts/build-glyphs.mjs
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(here, '../../../apps/web/package.json'))
const pkg = dirname(require.resolve('lucide-react/package.json'))
const dir = join(pkg, 'dist/esm/icons')
const version = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version

// Skip variants that add nothing for explainer graphics (text formatting, near-duplicates).
const SKIP =
  /^(a-arrow|a-large|align-|arrow-(big|down-(a|z|0|1|n|w)|up-(a|z|0|1|n|w))|bold|italic|underline|strikethrough|heading-|list-(collapse|end|filter|indent|minus|ordered|plus|restart|start|todo|tree|x|chevrons)|text-(align|cursor|quote|search|select|wrap)|pilcrow|subscript|superscript|remove-formatting|type-outline|whole-word|wrap-text|letter-text|case-|regex|spell-check|panel-|square-(arrow|chevron|dashed|split|bottom|m|pi|sigma|slash|function|code|library|menu|mouse|parking|percent|plus|minus|power|radical|scissors|stack|star|terminal|user|activity|asterisk|check|divide|dot|equal|kanban|pen|play|x)|circle-(arrow|chevron|dashed|divide|dot|equal|gauge|minus|parking|percent|pause|play|plus|power|slash|stop|user|ellipsis|fading|off|pound|dollar|question|small)|between-|chevrons?-|move-|corner-|grip|ellipsis|separator|dot$|rows-|columns-|table-(cells|columns|of|rows|properties)|wand-sparkles|tally|text$|ampersands?$|asterisk$|brackets?|braces$|parentheses$|decimals?-|sigma$|omega$|pi$|radical$|diff$|equal-|variable$|file-(axis|box|chart|check-2|code-2|cog|diff|digit|input|json-2|key-2|lock-2|minus-2|output|pen-line|plus-2|question|scan|search-2|signature|stack|symlink|terminal|type-2|volume-2|warning|x-2|badge-2)|folder-(cog|dot|git|input|kanban|open-dot|output|pen|root|search-2|symlink|sync|tree)|git-|github|gitlab|codepen|codesandbox|chromium|chrome|figma|framer|dribbble|facebook|instagram|linkedin|slack|trello|twitch|twitter|youtube|pocket|rail-symbol|dribble|webhook-off)/
const OFF = /-off$/

const num = (v) => Number(v)
function toPath([tag, a]) {
  switch (tag) {
    case 'path':
      return a.d
    case 'circle': {
      const [cx, cy, r] = [num(a.cx), num(a.cy), num(a.r)]
      return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
    }
    case 'ellipse': {
      const [cx, cy, rx, ry] = [num(a.cx), num(a.cy), num(a.rx), num(a.ry)]
      return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0`
    }
    case 'rect': {
      const [x, y, w, h] = [num(a.x ?? 0), num(a.y ?? 0), num(a.width), num(a.height)]
      const r = Math.min(num(a.rx ?? a.ry ?? 0), w / 2, h / 2)
      if (!r) return `M${x} ${y}h${w}v${h}h${-w}z`
      return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`
    }
    case 'line':
      return `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`
    case 'polyline':
    case 'polygon': {
      const pts = a.points
        .trim()
        .split(/[\s,]+/)
        .map(Number)
      let d = `M${pts[0]} ${pts[1]}`
      for (let i = 2; i < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`
      return tag === 'polygon' ? `${d}z` : d
    }
    default:
      throw new Error(`unknown element ${tag}`)
  }
}

const out = {}
/** Older names that point to a renamed icon (e.g. smile → face-slightly-smiling). */
const aliases = {}
for (const f of readdirSync(dir)
  .filter((x) => x.endsWith('.mjs'))
  .sort()) {
  const name = f.replace(/\.mjs$/, '')
  if (SKIP.test(name) || OFF.test(name)) continue
  const src = readFileSync(join(dir, f), 'utf8')
  const alias = /export \{ default \} from '\.\/([a-z0-9-]+)\.mjs'/.exec(src)
  if (alias) {
    aliases[name] = alias[1]
    continue
  }
  const m = /const __iconData = (\{[\s\S]*?\n\});/.exec(src)
  if (!m) continue
  // The data is a plain object literal (name, size, node): evaluate it without running the module.
  const data = Function(`"use strict";return (${m[1]})`)()
  if (data.name !== name || !Array.isArray(data.node)) continue
  // Compact numbers a little: drop leading zeros.
  out[name] = data.node
    .map(toPath)
    .join('')
    .replace(/(^|[^\d])0\./g, '$1.')
    .replace(/\s+/g, ' ')
}
const names = Object.keys(out)
const body = names.map((n) => `  '${n}': '${out[n]}',`).join('\n')
const kept = Object.entries(aliases).filter(([a, t]) => out[t] && !out[a])
const aliasBody = kept.map(([a, t]) => `  '${a}': '${t}',`).join('\n')
writeFileSync(
  join(here, '../src/motion/glyphs.data.ts'),
  `// Generated by scripts/build-glyphs.mjs from lucide-react ${version} (ISC licence, https://lucide.dev). Do not edit.
/** General-purpose icons: name → SVG path (24×24 box, drawn with a 2-unit round stroke). */
export const GLYPH_PATHS: Record<string, string> = {
${body}
}

/** Former names of renamed icons → the current name. */
export const GLYPH_ALIASES: Record<string, string> = {
${aliasBody}
}
`,
)
console.log(`${names.length} glyphs, ${kept.length} aliases`)
