# Frameloom

AI-first video editor for the browser. Edit video by talking to it.

- **Stack**: TanStack Start (Vite, React 19) · Tailwind v4 + shadcn/ui · Better Auth · Drizzle + Cloudflare D1 · R2 · TanStack AI + OpenRouter
- **Plan**: [`PLAN.md`](./PLAN.md) — architecture and phased roadmap
- **Docs**: [`docs/RUNBOOK.md`](docs/RUNBOOK.md) (deploy and operations) · [`docs/LAUNCH-CHECKLIST.md`](docs/LAUNCH-CHECKLIST.md)

![The Frameloom editor: media and text tools on the left, preview and timeline in the middle, the AI assistant on the right](docs/screenshots/editor.png)

| Home | Motion graphics |
|---|---|
| ![Home screen with the prompt box and quick tools](docs/screenshots/home.png) | ![Graphics gallery open beside the preview](docs/screenshots/graphics-gallery.png) |

## Features

- **Editor**: import, multi-track timeline, playback and export, all in the browser (decode and encode with Mediabunny)
- **Captions**: transcripts, caption styling and editing the video by editing its text
- **AI assistant**: chat that edits the timeline through the same commands as the UI, with undo and redo
- **AI tools**: script to video, voiceover and dubbing (ElevenLabs), a vision check of exported frames
- **Creative tools**: filters, effects, transitions, keyframes, stickers, audio ducking, beat sync, smart reframe
- **On-device vision**: background removal and face tracking with MediaPipe
- **Motion graphics**: deterministic Canvas2D templates the AI fills in and people edit in a panel
- **Cloud render**: server-side export in Cloudflare Containers for long or 4K videos
- **Workspaces**: projects, asset library, sharing, guest comments, teams and invites
- **Accounts**: sign-in with two-step verification, plans and billing (Stripe), usage metering
- **Runs on any OpenAI-compatible model**: OpenRouter by default, or a local server through `AI_BASE_URL`

## Status

| Phase | Scope | Status |
|---|---|---|
| 0 | Foundations: monorepo, design system, auth, workspaces, app shell | ✅ Done |
| 1 | Editor core: import, timeline, playback, export | ✅ Done |
| 2 | Captions and transcript editing | ✅ Done |
| 3 | AI assistant | ✅ Done |
| 4 | Creative panels and effects | ✅ Done |
| 5 | Workspace and assets | ✅ Done |
| 6 | AI tools | ✅ Done |
| 7 | Accounts, billing, team, settings | ✅ Done |
| 8 | Hardening and launch | ✅ Done (launch steps: docs/LAUNCH-CHECKLIST.md) |
| + | Cloud render; motion graphics (template catalog the AI fills in) | ✅ Done |

## Develop

Requirements: Node 22+, pnpm 10.

```bash
pnpm install
cp apps/web/.dev.vars.example apps/web/.dev.vars   # set BETTER_AUTH_SECRET and an AI provider:
                                                   # OPENROUTER_API_KEY, or AI_BASE_URL + AI_API_KEY + AI_MODEL
                                                   # for any OpenAI-compatible server
                                                   # optional: ELEVENLABS_API_KEY for AI voiceover / dubbing
                                                   # optional: VISION_BASE_URL + VISION_MODEL (e.g. local Ollama
                                                   #   qwen2.5vl:3b) for the export frame check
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
  src/motion/       motion-graphic templates (the AI's reusable "skills"): registry, drawing kit, brand logos
apps/web/src/features/vision   on-device MediaPipe: background removal, face tracking for smart reframe
```

## Motion graphics

Animated templates (app grid, apps into one, chat, calendar booking, sheet update, checklist, phone
notifications, end card) live in `packages/engine/src/motion/`. Each is a deterministic Canvas2D
animation drawn from `{ template, params }`, so preview, export and cloud render match. The AI never
draws pixels: script-to-video and the assistant pick a template and fill its params from the catalog
text (`describeMotionCatalog()`), and people edit the same params in the Graphics panel.

To add a template: write `templates/<id>.ts` (zod params with defaults, inspector fields, `size`,
`draw` using `kit.ts`), list it in `MOTION_TEMPLATES` (`motion/index.ts`), and the gallery, inspector,
assistant and script tool pick it up. `motion.test.ts` checks every template draws, is deterministic
and fits the frame in each aspect.

Brand logos come from [Simple Icons](https://simpleicons.org) (CC0). They remain trademarks of their
owners; using them in a video is the user's responsibility (see the launch checklist).

## License

[MIT](LICENSE). Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
