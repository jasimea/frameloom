# Frameloom

AI-first video editor for the browser. Edit video by talking to it.

- **Stack**: TanStack Start (Vite, React 19) · Tailwind v4 + shadcn/ui · Better Auth · Drizzle + Cloudflare D1 · R2 · TanStack AI + OpenRouter
- **Plan**: [`PLAN.md`](./PLAN.md) — architecture and phased roadmap
- **Designs**: Frameloom UI canvas (54 screens, dark/light, desktop/mobile)

## Status

| Phase | Scope | Status |
|---|---|---|
| 0 | Foundations: monorepo, design system, auth, workspaces, app shell, CI | ✅ Done |
| 1 | Editor core: import, timeline, playback, export | ✅ Done |
| 2 | Captions and transcript editing | ✅ Done |
| 3 | AI assistant | ✅ Done |
| 4 | Creative panels and effects | ⏳ Next |
| 5 | Workspace and assets | |
| 6 | AI tools | |
| 7 | Accounts, billing, team, settings | |
| 8 | Hardening and launch | |

## Develop

Requirements: Node 22+, pnpm 10.

```bash
pnpm install
cp apps/web/.dev.vars.example apps/web/.dev.vars   # set BETTER_AUTH_SECRET and OPENROUTER_API_KEY
                                                   # ALLOW_AI_MOCK=1 enables the keyless test model (never in production)
pnpm --filter web db:migrate:local                 # create the local D1 database
pnpm dev                                           # http://localhost:3000
```

## Test

```bash
pnpm lint && pnpm typecheck && pnpm test           # lint, types, unit tests
pnpm --filter web exec playwright install chromium # once
pnpm e2e                                           # end-to-end (desktop + mobile)
node apps/web/scripts/make-fixtures.mjs            # regenerate test media (Chromium, no ffmpeg)
```

## Deploy (Cloudflare)

```bash
cd apps/web
wrangler d1 create frameloom        # put the id into wrangler.jsonc
wrangler r2 bucket create frameloom-media
wrangler secret put BETTER_AUTH_SECRET
pnpm db:migrate:remote
pnpm deploy
```

## Layout

```
apps/web            TanStack Start app (routes, UI, server functions)
  src/routes        file routes (_app = signed-in shell)
  src/server        auth, D1 schema, server functions
  src/components    app components + shadcn/ui
  drizzle           D1 migrations
  e2e               Playwright tests
packages/schema     project document schema (zod), time in µs
packages/engine     timeline commands, undo/redo, renderer; browser/ = decode, playback, export (Mediabunny)
```
