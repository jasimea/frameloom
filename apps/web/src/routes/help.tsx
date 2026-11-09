import { createFileRoute, Link } from '@tanstack/react-router'
import { ArrowLeft, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { LogoMark } from '@/components/app/logo'
import { Input } from '@/components/ui/input'
import { HELP, type HelpArticle, type HelpBlock } from '@/features/help/content'

export const Route = createFileRoute('/help')({
  head: () => ({
    meta: [
      { title: 'Help · Frameloom' },
      { name: 'description', content: 'How to edit, caption, share and publish videos with Frameloom.' },
    ],
  }),
  component: Help,
})

const text = (a: HelpArticle) =>
  [a.title, ...a.blocks.flatMap((b) => ('p' in b ? [b.p] : 'steps' in b ? b.steps : b.keys.flat()))]
    .join(' ')
    .toLowerCase()

function Block({ b }: { b: HelpBlock }) {
  if ('p' in b) return <p className="text-muted-foreground">{b.p}</p>
  if ('steps' in b)
    return (
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-muted-foreground marker:text-foreground">
        {b.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    )
  return (
    <table className="w-full text-sm">
      <tbody>
        {b.keys.map(([k, v]) => (
          <tr key={k} className="border-b last:border-b-0">
            <td className="py-2 pr-4 align-top">
              <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs whitespace-nowrap">{k}</kbd>
            </td>
            <td className="py-2 text-muted-foreground">{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Help() {
  const { session } = Route.useRouteContext()
  const [q, setQ] = useState('')
  const sections = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return HELP
    return HELP.map((s) => ({ ...s, articles: s.articles.filter((a) => text(a).includes(needle)) })).filter(
      (s) => s.articles.length,
    )
  }, [q])

  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-10 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <Link to={session ? '/' : '/welcome'} className="flex items-center gap-2 font-semibold">
            <LogoMark className="size-7" />
            Frameloom
          </Link>
          <span className="text-muted-foreground">Help</span>
          <div className="flex-1" />
          {session ? (
            <Link to="/" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-4" />
              Back to the app
            </Link>
          ) : (
            <Link to="/sign-in" className="text-sm text-muted-foreground hover:text-foreground">
              Sign in
            </Link>
          )}
        </div>
      </header>

      <div className="mx-auto grid max-w-5xl gap-10 px-4 py-10 md:grid-cols-[200px_1fr]">
        <nav aria-label="Help topics" className="hidden md:block">
          <ul className="sticky top-24 flex flex-col gap-1 text-sm">
            {HELP.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="block rounded-md px-2 py-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <main className="flex min-w-0 flex-col gap-10">
          <div className="flex flex-col gap-4">
            <h1 className="text-3xl font-semibold tracking-tight">How can we help?</h1>
            <div className="relative max-w-md">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search help"
                aria-label="Search help"
                className="pl-9"
              />
            </div>
          </div>

          {sections.length === 0 && (
            <p className="text-muted-foreground" data-testid="help-empty">
              Nothing matches “{q}”. Try another word.
            </p>
          )}

          {sections.map((s) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`} className="scroll-mt-20">
              <h2 id={`${s.id}-title`} className="mb-4 text-xl font-semibold">
                {s.title}
              </h2>
              <div className="flex flex-col gap-4">
                {s.articles.map((a) => (
                  <article
                    key={a.id}
                    id={a.id}
                    className="flex scroll-mt-20 flex-col gap-3 rounded-xl border bg-card p-5"
                    data-testid="help-article"
                  >
                    <h3 className="font-medium">{a.title}</h3>
                    {a.blocks.map((b, i) => (
                      <Block key={i} b={b} />
                    ))}
                  </article>
                ))}
              </div>
            </section>
          ))}
          <p className="text-xs text-muted-foreground">
            Frameloom uses open-source icons, sounds and shaders.{' '}
            <a href="/third-party-notices.txt" className="underline underline-offset-2">
              Open-source notices
            </a>
          </p>
        </main>
      </div>
    </div>
  )
}
