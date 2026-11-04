/**
 * Plans and what they include. The server enforces seats, storage and the AI budget;
 * the editor enforces export resolution and the Free watermark.
 */
export const PLAN_IDS = ['free', 'pro', 'team'] as const
export type PlanId = (typeof PLAN_IDS)[number]

export interface Plan {
  id: PlanId
  name: string
  /** USD per month (display only; Stripe prices are the source of truth). */
  price: number
  blurb: string
  seats: number
  storageGb: number
  /** Default monthly AI budget in cents (admins can lower it). */
  aiCents: number
  /** Longest export short edge (1080 = Full HD, 2160 = 4K). */
  maxExport: number
  watermark: boolean
  reviewLinks: boolean
  /** Server-side export (headless Chrome in a container) for long or heavy projects. */
  cloudRender: boolean
  features: string[]
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    blurb: 'Try everything on small projects.',
    seats: 2,
    storageGb: 2,
    aiCents: 500,
    maxExport: 1080,
    watermark: true,
    reviewLinks: true,
    cloudRender: false,
    features: ['2 seats', '2 GB storage', '$5 of AI per month', '1080p export with a small watermark'],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price: 15,
    blurb: 'For creators who publish every week.',
    seats: 3,
    storageGb: 100,
    aiCents: 5000,
    maxExport: 2160,
    watermark: false,
    reviewLinks: true,
    cloudRender: true,
    features: [
      '3 seats',
      '100 GB storage',
      '$50 of AI per month',
      '4K export, no watermark',
      'Cloud render for long videos',
      'Brand kits and templates',
    ],
  },
  team: {
    id: 'team',
    name: 'Team',
    price: 40,
    blurb: 'Shared libraries, reviews and roles for teams.',
    seats: 10,
    storageGb: 1000,
    aiCents: 20000,
    maxExport: 2160,
    watermark: false,
    reviewLinks: true,
    cloudRender: true,
    features: ['10 seats', '1 TB storage', '$200 of AI per month', 'Everything in Pro', 'Priority support'],
  },
}

export const planOf = (id: string | null | undefined): Plan =>
  PLANS[(PLAN_IDS as readonly string[]).includes(id ?? '') ? (id as PlanId) : 'free']

export const GB = 1024 ** 3
