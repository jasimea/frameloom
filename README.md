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
| 4 | Creative panels and effects | ✅ Done |
| 5 | Workspace and assets | ✅ Done |
| 6 | AI tools | ✅ Done |
| 7 | Accounts, billing, team, settings | ✅ Done |
| 8 | Hardening and launch | ✅ Done (launch steps: docs/LAUNCH-CHECKLIST.md) |

## Develop

Requirements: Node 22+, pnpm 10.

```bash
pnpm install
cp apps/web/.dev.vars.example apps/web/.dev.vars   # set BETTER_AUTH_SECRET and an AI provider:
                                                   # OPENROUTER_API_KEY, or AI_BASE_URL + AI_API_KEY + AI_MODEL
                                                   # for any OpenAI-compatible server
                                                   # optional: ELEVENLABS_API_KEY for AI voiceover / dubbing
                                                   # ALLOW_AI_MOCK=1 enables the keyless test model (never in production)
pnpm --filter web db:migrate:local                 # create the local D1 database
pnpm dev                                           # http://localhost:3000
```

## Test

```bash
pnpm lint && pnpm typecheck && pnpm test           # lint, types, unit tests
pnpm --filter web exec playwright install chromium # once
pnpm e2e                                           # end-to-end (desktop + mobile, includes accessibility scan)
pnpm --filter web perf                             # performance budgets on the production build
node apps/web/scripts/make-fixtures.mjs            # regenerate test media (Chromium, no ffmpeg)
node apps/web/scripts/make-beat-wav.mjs            # regenerate the 120 BPM beat-sync fixture
node apps/web/scripts/make-fixtures.mjs talk.mp4   # regenerate only the 30 s shorts fixture
```

## Deploy (Cloudflare)

See [docs/RUNBOOK.md](docs/RUNBOOK.md) for the first deploy, secrets, limits, backups and incidents,
and [docs/LAUNCH-CHECKLIST.md](docs/LAUNCH-CHECKLIST.md) for what is left before a public beta.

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
  src/render.ts     one render plan for preview, export and thumbnails (transitions, effects, masks, blend)
  src/looks.ts      filters, effects, transitions, animations, stickers, keyframe maths
  src/creative.ts   phase 4 commands (stickers, looks, keyframes, reframe, ducking, beat sync)
apps/web/src/features/vision   on-device MediaPipe: background removal, face tracking for smart reframe
```
