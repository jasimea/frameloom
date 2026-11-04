import { CaptionPreset } from '@frameloom/schema'
import { z } from 'zod'

const hex = z.string().regex(/^#[0-9a-f]{6}$/i)

/** Fonts the renderer can rely on everywhere (bundled Geist + common system fonts). */
export const BRAND_FONTS = [
  'Geist Variable',
  'Georgia',
  'Times New Roman',
  'Arial',
  'Arial Black',
  'Impact',
  'Trebuchet MS',
  'Verdana',
  'Courier New',
] as const

export const WATERMARK_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const

export const BrandKitData = z.object({
  colors: z.array(hex).max(8).default([]),
  headingFont: z.string().max(60).default('Geist Variable'),
  bodyFont: z.string().max(60).default('Geist Variable'),
  logoAssetId: z.string().nullable().default(null),
  caption: z
    .object({ preset: CaptionPreset, highlight: hex, color: hex })
    .default({ preset: 'bold-pop', highlight: '#facc15', color: '#ffffff' }),
  watermark: z
    .object({
      enabled: z.boolean(),
      position: z.enum(WATERMARK_POSITIONS),
      opacity: z.number().min(0.1).max(1),
      size: z.number().min(0.05).max(0.4),
    })
    .default({ enabled: true, position: 'top-right', opacity: 0.85, size: 0.14 }),
  introAssetId: z.string().nullable().default(null),
  outroAssetId: z.string().nullable().default(null),
  /** How the brand talks; the AI uses it for titles and post text. */
  voice: z.string().max(1000).default(''),
  website: z.string().max(300).default(''),
})
export type BrandKitData = z.infer<typeof BrandKitData>

export function parseKitData(raw: string | unknown): BrandKitData {
  try {
    return BrandKitData.parse(typeof raw === 'string' ? JSON.parse(raw) : raw)
  } catch {
    return BrandKitData.parse({})
  }
}

export type BrandKit = { id: string; name: string; data: BrandKitData; updatedAt: number }
