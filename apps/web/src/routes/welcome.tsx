import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import {
  Captions,
  Check,
  Languages,
  MessageSquare,
  MonitorSmartphone,
  Scissors,
  ShieldCheck,
  Sparkles,
  Users,
  Wand2,
} from 'lucide-react'
import { LogoMark } from '@/components/app/logo'
import { Button } from '@/components/ui/button'
import { PLAN_IDS, PLANS } from '@/lib/plans'

export const Route = createFileRoute('/welcome')({
  beforeLoad: ({ context }) => {
    if (context.session) throw redirect({ to: '/' })
  },
  head: () => ({
    meta: [
      { title: 'Frameloom: edit video by talking to it' },
      {
        name: 'description',
        content:
          'A video editor in your browser with an AI assistant: captions, cuts, shorts and translations, done by asking. Works on your phone.',
      },
      { property: 'og:title', content: 'Frameloom: edit video by talking to it' },
      { property: 'og:image', content: '/images/auth-banner.jpg' },
    ],
  }),
  component: Welcome,
})

const FEATURES = [
  {
    icon: Sparkles,
    title: 'An assistant that edits',
    body: 'Ask for “9:16 with captions and a title” and watch the timeline change. One click undoes the whole request.',
  },
  {
    icon: Captions,
    title: 'Captions on your device',
    body: 'Speech is transcribed in your browser. Style captions in a click, or edit the video by editing its words.',
  },
  {
    icon: Scissors,
    title: 'Long video to shorts',
    body: 'Drop in a recording and get vertical shorts of the best moments, reframed and captioned.',
  },
  {
    icon: Languages,
    title: 'Translate and dub',
    body: 'Translate captions and add an AI voice in another language, timed to your video.',
  },
  {
    icon: Wand2,
    title: 'Everything a timeline needs',
    body: 'Trims, splits, speed, transitions, filters, effects, stickers, keyframes, background removal and beat sync.',
  },
  {
    icon: MessageSquare,
    title: 'Review without accounts',
    body: 'Send a link. Clients watch and leave comments at a point in the video. You see them on your timeline.',
  },
] as const

function Welcome() {
  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-10 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <Link to="/welcome" className="flex items-center gap-2 font-semibold">
            <LogoMark className="size-7" />
            Frameloom
          </Link>
          <nav aria-label="Main" className="ml-6 hidden gap-5 text-sm text-muted-foreground sm:flex">
            <a href="#features" className="hover:text-foreground">
              Features
            </a>
            <a href="#pricing" className="hover:text-foreground">
              Pricing
            </a>
            <Link to="/help" className="hover:text-foreground">
              Help
            </Link>
          </nav>
          <div className="flex-1" />
          <Link to="/sign-in" className="text-sm text-muted-foreground hover:text-foreground">
            Sign in
          </Link>
          <Button asChild size="sm">
            <Link to="/sign-up">Start free</Link>
          </Button>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 md:grid-cols-2 md:py-24">
          <div className="flex flex-col gap-6">
            <h1 className="text-4xl font-semibold tracking-tight text-balance md:text-5xl">
              Edit video by talking to it
            </h1>
            <p className="max-w-lg text-lg text-muted-foreground">
              Frameloom is a video editor that runs in your browser, on a laptop or a phone. Ask its assistant for
              captions, cuts, shorts or a translation, and keep full control of every frame.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button asChild size="lg">
                <Link to="/sign-up">Start free</Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <a href="#features">See what it does</a>
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">Free plan, no card needed.</p>
          </div>
          <figure className="relative overflow-hidden rounded-2xl border">
            <img
              src="/images/auth-banner.jpg"
              alt="A person standing in front of a waterfall, framed as a vertical video with a caption"
              className="aspect-[4/5] w-full object-cover"
            />
            <span className="absolute bottom-[18%] left-1/2 -translate-x-1/2 rounded-lg bg-black/70 px-3 py-1.5 text-lg font-bold whitespace-nowrap text-white">
              chasing <span className="rounded bg-yellow-400 px-1 text-black">WATERFALLS</span>
            </span>
            <figcaption className="absolute right-2 bottom-2 rounded bg-black/60 px-1.5 text-[11px] text-zinc-300">
              Photo: “Filming The Wild”, Unsplash (CC0)
            </figcaption>
          </figure>
        </section>

        <section id="features" aria-labelledby="features-title" className="scroll-mt-16 border-t">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 id="features-title" className="mb-10 text-3xl font-semibold tracking-tight">
              From raw clips to a finished post
            </h2>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <li key={f.title} className="flex flex-col gap-2 rounded-xl border bg-card p-5">
                  <f.icon className="size-5 text-primary-text" aria-hidden />
                  <h3 className="font-medium">{f.title}</h3>
                  <p className="text-sm text-muted-foreground">{f.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="trust-title" className="border-t">
          <div className="mx-auto grid max-w-6xl gap-6 px-4 py-16 md:grid-cols-3">
            <h2 id="trust-title" className="sr-only">
              Why teams choose Frameloom
            </h2>
            {[
              {
                icon: MonitorSmartphone,
                title: 'Works where you are',
                body: 'The same editor on a laptop or a phone. Install it as an app, nothing to download.',
              },
              {
                icon: Users,
                title: 'Built for teams',
                body: 'Shared workspaces, roles, brand kits, templates and a media library everyone can reuse.',
              },
              {
                icon: ShieldCheck,
                title: 'Private by default',
                body: 'Transcription happens on your device. Two-step sign-in, data export and account deletion are built in.',
              },
            ].map((f) => (
              <div key={f.title} className="flex gap-3">
                <f.icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
                <div className="flex flex-col gap-1">
                  <h3 className="font-medium">{f.title}</h3>
                  <p className="text-sm text-muted-foreground">{f.body}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-16 border-t">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 id="pricing-title" className="mb-2 text-3xl font-semibold tracking-tight">
              Pricing
            </h2>
            <p className="mb-10 text-muted-foreground">Start free. Upgrade when you need more seats, storage or 4K.</p>
            <ul className="grid gap-4 md:grid-cols-3">
              {PLAN_IDS.map((id) => {
                const p = PLANS[id]
                return (
                  <li
                    key={id}
                    className="flex flex-col gap-4 rounded-xl border bg-card p-6 data-[popular=true]:border-primary"
                    data-popular={id === 'pro'}
                    data-testid={`price-${id}`}
                  >
                    <div className="flex flex-col gap-1">
                      <h3 className="font-medium">{p.name}</h3>
                      <p className="text-sm text-muted-foreground">{p.blurb}</p>
                    </div>
                    <p>
                      <span className="text-3xl font-semibold">${p.price}</span>
                      <span className="text-sm text-muted-foreground"> / month</span>
                    </p>
                    <ul className="flex flex-1 flex-col gap-2 text-sm">
                      {p.features.map((f) => (
                        <li key={f} className="flex gap-2">
                          <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                          {f}
                        </li>
                      ))}
                    </ul>
                    <Button asChild variant={id === 'pro' ? 'default' : 'outline'}>
                      <Link to="/sign-up">{id === 'free' ? 'Start free' : `Start with ${p.name}`}</Link>
                    </Button>
                  </li>
                )
              })}
            </ul>
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-8 text-sm text-muted-foreground">
          <span className="flex items-center gap-2">
            <LogoMark className="size-5" />
            Frameloom
          </span>
          <div className="flex-1" />
          <Link to="/help" className="hover:text-foreground">
            Help
          </Link>
          <Link to="/sign-in" className="hover:text-foreground">
            Sign in
          </Link>
        </div>
      </footer>
    </div>
  )
}
