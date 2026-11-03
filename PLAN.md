# Frameloom — End-to-End Implementation Plan

AI-first, browser-based video editor. Web only, mobile friendly. Built on Vite + TanStack Start, deployed to Cloudflare, AI through OpenRouter (TanStack AI).

Design source of truth: **Frameloom UI canvas** — https://claude.ai/artifact/DKmfw2nkwKFCd4U5U3QBFh (54 screens, dark + light, desktop + mobile, shadcn/ui).

---

## 1. What v1 must do

Everything shown in the designs, delivered in phases (section 12):

| Area      | Capabilities                                                                                                                                                                                                                                   |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Editor    | Multi-track timeline (video, overlay, text, captions, music, voice), trim/split/ripple/snap/undo, transforms, speed, keyframes, text, stickers, effects, transitions, filters, preview with safe zones, export in browser                      |
| AI        | Always-on assistant that edits the timeline, auto captions, edit by transcript, remove silences/fillers, smart reframe, background removal, long video → shorts, script → video, translate & dub, B-roll, music generation, post text/hashtags |
| Workspace | Projects, folders, shared with me, library, templates, brand kits, trash                                                                                                                                                                       |
| Team      | Workspaces, members & roles, review links, comments, activity center, notifications                                                                                                                                                            |
| Account   | Sign in/up, settings (12 sections), plans & billing, usage metering, integrations                                                                                                                                                              |
| Platform  | Dark + light theme, mobile layouts, PWA install                                                                                                                                                                                                |

---

## 2. Architecture

```
┌──────────────────────────── Browser ────────────────────────────┐
│ TanStack Start (React) UI  ── shadcn/ui + Tailwind v4 tokens    │
│   │                                                             │
│   ├─ Editor store (Zustand + Immer, command/undo stack)         │
│   ├─ Engine worker  (OffscreenCanvas + WebGL2 compositor)       │
│   │     ├─ Decode: WebCodecs via Mediabunny sinks               │
│   │     └─ Export: Mediabunny Output (H.264/AAC MP4, WebM)      │
│   ├─ Audio: Web Audio graph (preview) / OfflineAudioContext     │
│   ├─ ML workers: Whisper (transformers.js), segmentation,       │
│   │             MediaPipe face tracking                         │
│   └─ OPFS cache: proxies, thumbnails, waveforms, models         │
└───────────────┬─────────────────────────────────────────────────┘
                │ server functions / SSE / WebSocket
┌───────────────▼──────────── Cloudflare ─────────────────────────┐
│ Worker (TanStack Start SSR + API)                               │
│   ├─ TanStack AI chat()  → OpenRouter (assistant, scripts…)     │
│   ├─ Better Auth (sessions)                                     │
│   ├─ D1 (relational data, Drizzle ORM)                          │
│   ├─ R2 (media, proxies, exports, project snapshots)            │
│   ├─ Queues + Workflows (long AI jobs: dub, shorts, B-roll)     │
│   ├─ Durable Objects (per-workspace activity feed, presence,    │
│   │                   per-project edit lock / co-editing)       │
│   ├─ Containers (FFmpeg fallback: odd codecs, cloud render)     │
│   └─ KV (feature flags, rate-limit counters)                    │
└───────────────┬─────────────────────────────────────────────────┘
                │
   OpenRouter · ElevenLabs (TTS/dub/music) · Pexels/Pixabay · Stripe · Resend
```

Key principles

1. **One project format** (JSON) shared by UI, renderer, exporter and AI. Every edit — manual or AI — is a command on that document, so everything is undoable and diffable.
2. **Rendering happens in the browser** (preview and export) → near-zero server cost. Server rendering (Containers) is a fallback, not the default.
3. **AI never touches pixels directly.** The assistant calls typed tools that produce commands. Heavy AI (dubbing, shorts) runs as jobs that write results back as commands.
4. **Local-first editing**: the project autosaves to IndexedDB instantly and syncs to D1/R2 in the background.

---

## 3. Tech stack

| Layer                 | Choice                                                                                       | Why                                                               |
| --------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Framework             | **TanStack Start** (Vite) + TanStack Router                                                  | File routes, server functions, SSR, first-class Cloudflare deploy |
| Data fetching         | TanStack Query                                                                               | Caching, optimistic updates for projects/library                  |
| AI SDK                | **TanStack AI** + `@tanstack/ai-openrouter`                                                  | Streaming chat, isomorphic tools (`.server()` / `.client()`)      |
| UI                    | shadcn/ui (new-york), Tailwind v4, Radix, Lucide, Geist font                                 | Matches the designs; tokens for dark/light                        |
| Editor state          | Zustand + Immer + custom command stack                                                       | Fast, serializable, undo/redo                                     |
| Timeline UI           | Custom virtualized canvas/DOM hybrid, `@dnd-kit` for drags                                   | Smooth zoom/scroll with many clips                                |
| Media                 | **Mediabunny** (demux/decode/encode/mux on WebCodecs), Web Audio                             | Fast in-browser decode + export                                   |
| Compositing           | WebGL2 in a worker (OffscreenCanvas); shaders for filters/transitions/effects                | GPU speed, same code for preview and export                       |
| On-device ML          | transformers.js (Whisper w/ word timestamps, segmentation), MediaPipe Tasks (face detection) | Free, private captions/BG removal/reframe                         |
| Backend               | Cloudflare Workers, D1 + **Drizzle**, R2, Queues, Workflows, Durable Objects, Containers, KV | One platform, no servers                                          |
| Auth                  | **Better Auth** (email/password, magic link, Google, Apple, 2FA, organizations)              | Runs on Workers + D1                                              |
| Payments              | Stripe (subscriptions + metered AI minutes)                                                  | Plans in designs                                                  |
| Email                 | Resend                                                                                       | Invites, magic links, notifications                               |
| TTS / dubbing / music | ElevenLabs API                                                                               | OpenRouter does not provide TTS                                   |
| Stock                 | Pexels + Pixabay APIs                                                                        | Free stock footage & music                                        |
| Observability         | Sentry (browser + Worker), Cloudflare Workers Logs/Analytics                                 | Errors, performance                                               |
| Testing               | Vitest, Playwright, golden-frame render tests                                                | Engine correctness                                                |
| Tooling               | pnpm workspaces, Turborepo, Biome (lint/format), TypeScript strict                           | Monorepo hygiene                                                  |

---

## 4. Repository layout

```
frameloom/
├─ apps/
│  └─ web/                     # TanStack Start app (UI + server functions + API routes)
│     ├─ src/routes/           # file routes (section 11)
│     ├─ src/features/         # editor, library, projects, settings, ai, billing…
│     ├─ src/server/           # server fns, auth, db, r2, jobs, ai adapters
│     └─ wrangler.jsonc        # Cloudflare bindings
├─ packages/
│  ├─ schema/                  # Project JSON schema (zod), types, migrations
│  ├─ engine/                  # Framework-free: timeline math, commands, renderer, export
│  ├─ media/                   # Import, proxies, thumbnails, waveforms, OPFS cache
│  ├─ ml/                      # Whisper, segmentation, face tracking workers
│  ├─ ai-tools/                # Tool definitions shared by client & server
│  ├─ ui/                      # shadcn components + Frameloom tokens (dark/light)
│  └─ db/                      # Drizzle schema + migrations for D1
├─ services/
│  ├─ jobs/                    # Queue consumers + Workflows (dub, shorts, b-roll…)
│  ├─ realtime/                # Durable Objects (activity, presence, project room)
│  └─ render/                  # Container image: FFmpeg transcode + cloud render
└─ e2e/                        # Playwright suites
```

---

## 5. The editor engine (`packages/schema`, `packages/engine`, `packages/media`)

### 5.1 Project document (v1 schema, versioned with migrations)

```ts
Project {
  id, version, name, canvas: { width, height, fps, background },
  assets: Record<AssetId, { kind: 'video'|'audio'|'image'|'font'|'lottie', r2Key, proxyKey?, duration, width?, height?, hasAudio, transcriptId? }>,
  tracks: Track[]          // ordered bottom→top
  markers: Marker[]
  captionStyle: CaptionStyle
  brandKitId?: string
}
Track { id, kind: 'video'|'overlay'|'text'|'caption'|'audio', name, muted, locked, hidden, clips: Clip[] }
Clip  { id, assetId?, start, duration, inPoint, speed | speedCurve, volume, fadeIn, fadeOut,
        transform: { x, y, scale, rotation, opacity, crop, flip }, keyframes: Keyframe[],
        effects: Effect[], filter?: { id, strength }, adjust: { brightness, contrast, saturation, temperature… },
        transitionIn?: { id, duration }, blendMode, mask?,
        text?: { content, style, animationIn/Out/Loop }, caption?: { words: Word[] } }
```

Times stored in **microseconds (integers)** to avoid float drift; frame-snapped on export.

### 5.2 Commands & undo

- Every change is a `Command { do(doc), undo(doc), label, source: 'user'|'ai' }`.
- Grouped transactions (one AI request = one undoable group → “Undo all” in the assistant).
- Commands serialize, enabling autosave deltas, history, and later real-time collaboration.

### 5.3 Media pipeline (on import)

1. Probe with Mediabunny (codec, duration, rotation, audio).
2. If the browser can't decode (e.g. ProRes, some HEVC) → upload original, transcode in the **FFmpeg Container**, continue with the result.
3. Generate in a worker: **720p proxy** (H.264), thumbnail strip (sprite), waveform peaks, keyframe index. Cache in OPFS, upload proxy + sprites to R2.
4. Upload original to R2 with **presigned multipart upload** (resumable, progress in Activity center).
5. Kick off transcription (on device) and AI tagging (labels via a vision model on a few frames) for library search.

### 5.4 Playback

- Audio clock is master (Web Audio). The video worker decodes ahead using Mediabunny `VideoSampleSink` / `CanvasSink`, keeps a small frame ring buffer, composites on WebGL2, and posts `ImageBitmap`s to the preview canvas.
- Preview uses proxies; scrubbing uses nearest keyframe + thumbnail sprite for instant feedback.
- Quality setting (Auto/Full/Half) from Preferences.

### 5.5 Compositor

- WebGL2 pipeline per frame: for each visible layer (bottom→top) → sample texture → transform → crop/mask → adjust/filter (LUT shaders) → effects (shake, glitch, grain, VHS, light leak, zoom pulse…) → blend → transitions (two-input shaders).
- Text & captions rasterized with Canvas2D into textures (cached per string/style), animated by keyframes.
- **Same code** runs for preview and export (deterministic: given time t → identical frame).

### 5.6 Export (browser)

- Re-decode originals (not proxies), render each frame at target resolution in the worker, encode via Mediabunny `Output` (H.264 + AAC MP4 / VP9 WebM; GIF via palette pass).
- Audio: mix all tracks with `OfflineAudioContext` (volume, fades, ducking envelope, speed), encode AAC.
- Progress + ETA to Activity center; cancellable; result saved to device and optionally to R2.
- Fallback: **Cloud render** in the Container (headless Chromium running the same engine, or FFmpeg graph) for long videos / weak devices / mobile Safari.

---

## 6. Backend on Cloudflare

### 6.1 Bindings (`wrangler.jsonc`)

`DB` (D1), `MEDIA` (R2), `KV`, `JOBS` (Queue), `DUB_WORKFLOW` / `SHORTS_WORKFLOW` (Workflows), `ACTIVITY` / `PROJECT_ROOM` (Durable Objects), `RENDER` (Container), `AI` (Workers AI, optional fallback). Secrets: `OPENROUTER_API_KEY`, `ELEVENLABS_API_KEY`, `PEXELS_API_KEY`, `STRIPE_*`, `RESEND_API_KEY`, `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY`.

### 6.2 Data model (D1 via Drizzle)

```
users, sessions, accounts, verifications            (Better Auth)
workspaces(id, name, slug, icon, plan, stripe_customer_id, settings_json)
members(workspace_id, user_id, role: owner|admin|editor|viewer)
invites(workspace_id, email, role, token, expires_at)
folders(id, workspace_id, name, color, brand_kit_id)
projects(id, workspace_id, folder_id, owner_id, name, ratio, duration_us, status, thumb_key,
         doc_key, doc_version, visibility, deleted_at, updated_at)
project_shares(project_id, user_id|email, access: edit|comment|view)
assets(id, workspace_id, uploader_id, kind, name, r2_key, proxy_key, sprite_key, waveform_key,
       size, duration_us, width, height, fps, tags_json, source: upload|stock|ai|brand)
asset_usages(asset_id, project_id)
transcripts(id, asset_id, language, words_r2_key, engine)
brand_kits(id, workspace_id, name, colors_json, fonts_json, logos_json, caption_style_json,
           intro_asset_id, outro_asset_id, watermark_json, voice_json, tone_text)
templates(id, workspace_id|null, name, category, ratio, doc_key, thumb_key)
review_links(id, project_id, token, expires_at, password_hash, allow_comments)
comments(id, project_id, author_id|guest_name, time_us, body, resolved)
jobs(id, workspace_id, user_id, project_id, kind, status, progress, eta_s, input_json,
     result_json, error, created_at)
usage_events(id, workspace_id, user_id, feature, model, tokens_in, tokens_out,
             ai_minutes, cost_usd, created_at)
notifications(id, user_id, kind, payload_json, read_at)
notification_prefs(user_id, event, in_app, email, push)
integrations(workspace_id, provider, status, encrypted_tokens)
ai_settings(workspace_id, task, model_id) ; spend_limits(workspace_id, monthly_usd)
webhooks(workspace_id, url, secret, events)
```
Project documents themselves live in **R2** (`projects/{id}/v{n}.json`, plus periodic snapshots) — D1 keeps metadata and the latest pointer.

### 6.3 API surface (TanStack Start server functions + a few HTTP routes)

- Auth: Better Auth handler at `/api/auth/*`.
- Projects: list/filter/sort, create (blank, template, AI draft), rename, move, duplicate, archive, trash/restore, save doc (optimistic version check), history.
- Media: `createUpload` (presigned multipart), `completeUpload`, `listAssets`, `tagAsset`, signed GET URLs, delete.
- AI: `POST /api/ai/chat` (TanStack AI SSE), `generateScript`, `findClips`, `translate`, `hashtags`, `generateImage`, `stockSearch`.
- Jobs: `enqueue(kind, input)`, `getJob`, `cancelJob`; WebSocket `/api/activity` (Durable Object) for live progress.
- Workspace: members, invites, roles, folders, brand kits, templates, review links, comments.
- Billing: Stripe checkout/portal, webhook handler, usage summaries.
- Settings: profile, preferences, notifications, AI models per task, spend limit, privacy flags, integrations (OAuth), webhooks.

### 6.4 Permissions

Role matrix (owner/admin/editor/viewer) + per-project share access, enforced in a single `authorize(ctx, action, resource)` helper used by every server function. Review links get a scoped, expiring token.

---

## 7. AI features — how each one works

| Feature                    | Runs where                            | How                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Assistant**              | Worker → OpenRouter, tools in browser | TanStack AI `chat()` with typed tools. Client tools (`.client()`) apply commands to the editor store; server tools (`.server()`) do lookups (stock search, transcript search). System prompt includes a compact timeline summary + transcript excerpt + selection. Each reply = one undo group, rendered as the “N changes applied” card.                     |
| Assistant tools (v1)       | —                                     | `get_timeline`, `select`, `split`, `trim`, `delete_range`, `move_clip`, `set_speed`, `add_text`, `add_captions`, `style_captions`, `remove_silences`, `remove_fillers`, `cut_to_duration`, `reframe`, `add_music`, `duck_audio`, `add_broll`, `apply_filter`, `add_transition`, `add_effect`, `set_aspect`, `translate_captions`, `write_post_text`, `export` |
| Auto captions / transcript | Browser (default), server fallback    | Whisper via transformers.js in a worker with `return_timestamps: 'word'`. Fallback for weak devices: server transcription with word timestamps (ElevenLabs Scribe or another provider that returns word timing; confirm Workers AI Whisper's word-timestamp support before using it).                                                                         |
| Edit by transcript         | Browser                               | Words map to source time ranges; deleting words emits `delete_range` commands.                                                                                                                                                                                                                                                                                |
| Silences & fillers         | Browser                               | RMS/VAD on audio + filler-word list from the transcript → candidate cuts with a preview before applying.                                                                                                                                                                                                                                                      |
| Smart reframe              | Browser                               | MediaPipe face/object detection on proxy frames → smoothed crop path → keyframes on the clip transform.                                                                                                                                                                                                                                                       |
| Background removal         | Browser (WebGPU) / Container fallback | Person segmentation model per frame → alpha mask texture cached to OPFS.                                                                                                                                                                                                                                                                                      |
| Long → shorts              | Workflow job                          | Transcript chunks → LLM scores segments (hook, payoff, standalone) → top N clips → auto reframe + captions → new projects.                                                                                                                                                                                                                                    |
| Script → video             | Server fn + job                       | LLM writes scenes → per scene: stock search (Pexels) or library match or image generation → ElevenLabs voiceover → music → captions → builds a project doc.                                                                                                                                                                                                   |
| Translate & dub            | Workflow job                          | Transcript → LLM translation (time-aware) → ElevenLabs dubbing / TTS (voice clone with consent) → fit timing → new project version per language.                                                                                                                                                                                                              |
| B-roll                     | Server tool + job                     | Keywords from transcript → stock search → place on overlay track.                                                                                                                                                                                                                                                                                             |
| Music                      | Job                                   | ElevenLabs music generation or stock music search by mood/BPM.                                                                                                                                                                                                                                                                                                |
| Post text / hashtags       | Server fn                             | LLM with brand voice from the brand kit.                                                                                                                                                                                                                                                                                                                      |
| Library AI tags & search   | Job                                   | Sample 3–5 frames → vision model on OpenRouter → tags + embedding-free keyword search in D1 (Vectorize later).                                                                                                                                                                                                                                                |

**Model routing**: per-task model chosen in Settings → AI and models (defaults: Sonnet for assistant/clip finding, Opus for scripts, Haiku for translation/hashtags). Stored per workspace; requests go through one `aiCall(task, …)` wrapper that logs `usage_events`, enforces spend limits, retries, and falls back to a secondary model.

**Cost & privacy controls**: per-workspace monthly limit, AI minutes metering for plans, transcript-only context by default, option for zero-data-retention providers (OpenRouter provider routing), no frames leave the device unless a feature needs them.

---

## 8. Background jobs & Activity center

- Every long task (upload, transcription, export, dub, shorts, B-roll, music, cloud render) is a `job` row.
- Browser-side jobs (export, on-device transcription) report progress to the same Activity store and, when signed in, mirror state to the server so other tabs/devices see it.
- Server jobs: Queue → consumer or **Workflow** (durable multi-step with retries). Progress pushed to the workspace **Durable Object**, which broadcasts over WebSocket to the sidebar indicator, Activity panel and toasts.
- Notifications (in-app/email/push) are fanned out by event type using user preferences.

---

## 9. Collaboration & sharing

- **v1**: one editor at a time per project (Durable Object lock with presence avatars and “Request to edit”). Others can view and comment.
- **Review links**: read-only player with time-coded comments, optional password and expiry, approve button.
- **v2**: real-time co-editing using the command stream (or Yjs) through the project Durable Object.

---

## 10. Plans & billing

- Stripe products: Free / Pro (per seat) / Team (per seat). Prices are placeholders in the designs.
- Entitlements checked server-side: max export resolution, watermark, AI minutes, storage, seats, brand kits, review links.
- AI minutes metered from `usage_events`; overages blocked or billed (decision needed).
- Stripe webhooks update `workspaces.plan`; billing portal for invoices/payment methods.

---

## 11. Frontend routes (map to designs)

```
/sign-in, /sign-up, /forgot, /verify                      Sign in / Sign up
/                       → Home                            Home (+ prompt box, quick tools)
/projects               Projects (grid/list, tabs, bulk actions, trash)
/projects/folder/$id    Folder
/shared                 Shared with me
/library                Library (sections, search, detail panel)
/templates              Templates
/brand                  Brand kit(s)
/ai/script              Script to video
/ai/shorts/$projectId   Long video to shorts
/edit/$projectId        Editor (rail panels, preview, timeline, assistant)
/edit/$projectId/transcript   Edit by transcript
/r/$token               Public review link
/settings/profile | preferences | notifications | shortcuts
/settings/workspace | members | billing | usage
/settings/ai | storage | privacy | integrations
```
Dialogs (Export, Translate & dub, Activity) are route-less overlays with URL search params for deep links.

**Design system implementation**: port `ui.css` tokens into Tailwind v4 `@theme` + shadcn CSS variables (`:root` dark default, `.light` class), generate shadcn components, add Frameloom variants (`ai` button/badge/chip, sidebar groups, timeline track colors). Theme switch in Preferences (Dark / Light / System); preview canvas always dark.

**Mobile**: same routes; responsive layouts switch at `md` to bottom nav, sheet-based panels (Vaul drawer), fixed-center-playhead timeline, 44px touch targets. PWA manifest + service worker for install and offline project open.

---

## 12. Phased roadmap

Estimates assume 2–3 engineers (with AI pair-programming). Each phase ends with a demoable build on a Cloudflare preview URL.

### Phase 0 — Foundations (1–2 weeks)

- Monorepo, TanStack Start on Cloudflare (`@cloudflare/vite-plugin`, Wrangler), CI (GitHub Actions: typecheck, lint, test, preview deploy per PR).
- Design system: tokens (dark/light), shadcn components, app shell + sidebar, Geist.
- D1 + Drizzle migrations, R2 bucket, Better Auth (email/password, Google, magic link), workspaces + members.
- Sentry, logging, feature flags (KV).
  **Done when**: a user can sign up, gets a workspace, sees Home in both themes on desktop and mobile.

### Phase 1 — Editor core (5–6 weeks)

- Project schema + migrations, command stack, autosave (IndexedDB → D1/R2).
- Import: probe, proxy, thumbnails, waveforms, resumable R2 upload, Activity progress.
- Timeline UI: tracks, clips, trim/split/move/ripple/snap/zoom, multi-select, keyboard shortcuts.
- Playback engine (worker + WebGL2 + Web Audio), preview toolbar, safe zones, transport.
- Panels: Media, Text (presets), Audio (import + volume/fades), Clip settings (transform, speed, adjust, opacity).
- Export in browser (MP4 1080p) with progress/cancel.
  **Done when**: import 3 clips + music, cut a 30s vertical video with text, export a correct MP4 in Chrome, Safari and Firefox.

### Phase 2 — Captions & transcript editing (3 weeks)

- On-device Whisper worker (model download/cache), language detection, word timestamps.
- Caption track generation, 6 caption styles, highlight color, position, words/line, emoji.
- Edit by transcript view (strike-through cuts, fillers, pauses, restore).
- Remove silences / fillers with preview.
- Server transcription fallback.
  **Done when**: a 10-minute interview gets captions in < 2× realtime on a mid laptop and can be cut by deleting words.

### Phase 3 — AI assistant (3 weeks)

- TanStack AI chat route with OpenRouter adapter, streaming SSE, chat history per project.
- Client tools (timeline commands) + server tools (stock search, transcript search); undo-all groups; “Working on it” step UI; stop/retry.
- Assistant panel (expanded/collapsed), mobile sheet, context chips, suggestions.
- Usage metering + spend limit + model per task (Settings → AI and models).
  **Done when**: “cut the silences and make a 30s vertical version with bold captions” works end to end and is fully undoable.

### Phase 4 — Creative panels & effects (3–4 weeks)

- Stickers (static + Lottie/GIF), Effects (shader library), Transitions (two-input shaders), Filters (LUTs), keyframe animation UI, masks, blend modes, text animations.
- Smart reframe (MediaPipe), background removal (segmentation), audio ducking, beat detection + beat sync.
- Export options: 720p–4K, fps, WebM/GIF/audio-only, burn-in captions, SRT.
  **Done when**: every panel in the Editor designs is functional and exports match preview (golden-frame tests).

### Phase 5 — Workspace & assets (3–4 weeks)

- Projects (grid/list, filters, bulk actions, trash), folders, Shared with me, project sharing & access levels.
- Library (sections, AI tags, search, detail panel, usage tracking), stock (Pexels/Pixabay), fonts.
- Templates (gallery, team templates, “use template”, save as template).
- Brand kits (logos, colors, fonts, intro/outro/watermark, default caption style, brand voice), “Import from website”.
  **Done when**: a team of 3 can organise 20+ projects across folders and reuse library media and brand kits.

### Phase 6 — AI tools (5–6 weeks)

- Jobs infra: Queues, Workflows, Activity Durable Object, notifications, toasts.
- Long video → shorts (scoring, reframe, captions, batch export).
- Script → video (script editor, scenes storyboard, swap/generate, voiceover, music, build timeline).
- Translate & dub (translation preview, voice options, lip-sync later), captions-only translation.
- B-roll insertion, music generation, post text & hashtags at export, AI image generation for scenes/stickers.
  **Done when**: each AI tool screen works end to end with progress in the Activity center and results opening in the editor.

### Phase 7 — Accounts, billing, team & settings (3 weeks)

- All 12 settings pages; members/invites/roles; 2FA; sessions.
- Stripe plans, checkout, portal, entitlements, metering; usage page.
- Review links + comments; notifications (in-app, email via Resend, web push); integrations (YouTube, Google Drive first; others later) and webhooks.
- Storage page + cleanup policies; privacy controls; data export.
  **Done when**: a paying team can invite members, share a review link, and see usage/billing.

### Phase 8 — Hardening & launch (3 weeks)

- Mobile polish (sheets, gestures, PWA), light theme QA, accessibility pass (keyboard, contrast, screen readers).
- Performance budgets (below), large-file tests (1h 4K), memory caps, device matrix (iPhone, Android mid-range, low-end laptop).
- Cloud render + FFmpeg fallback in Containers.
- Security review, rate limits, abuse controls (upload scanning, prompt-injection guards in tools), backups, runbooks.
- Marketing site + docs + onboarding tour.
  **Done when**: launch checklist green; public beta.

**Total**: ~29–35 weeks for the full designs. A sellable **MVP = Phases 0–3 + parts of 5 and 7** (projects, library basics, sign-in, Stripe) ≈ **14–16 weeks**.

---

## 13. Quality, testing & performance

- **Unit (Vitest)**: schema migrations, commands/undo, timeline math, caption chunking, silence detection, AI tool → command mapping.
- **Golden-frame tests**: render fixed projects at fixed times in headless Chromium; compare against reference PNGs (tolerance). Same for exported MP4 frame samples.
- **E2E (Playwright)**: sign up → import → edit → assistant → export; sharing; billing (Stripe test mode); mobile viewport runs.
- **AI evals**: a suite of 50+ assistant prompts with expected command outcomes; run on model changes.
- **Performance budgets**: editor interactive < 2.5s on mid laptop; timeline drag at 60fps with 200 clips; preview ≥ 30fps at 1080p proxy; export 1080p30 ≥ 1× realtime on M-series/modern Chrome; memory < 1.5 GB desktop / < 600 MB mobile.

---

## 14. DevOps

- Environments: `dev` (local `wrangler dev` + Miniflare), `preview` (per PR), `staging`, `production` — separate D1/R2/Queues per env.
- CI/CD: GitHub Actions → typecheck, lint, unit, build, D1 migrations, deploy (Wrangler), Playwright smoke on preview URL.
- Secrets via `wrangler secret`; OpenRouter/ElevenLabs keys never reach the browser.
- Monitoring: Sentry, Workers Logs, Queue depth & Workflow failure alerts, AI spend dashboard from `usage_events`.
- Backups: D1 time-travel/exports nightly; R2 lifecycle rules (exports TTL, trash purge after 30 days).

---

## 15. Security & compliance

- Signed, short-lived R2 URLs; per-workspace key prefixes; MIME/size validation; virus scan for uploads (job).
- CSRF/session hardening via Better Auth; 2FA; rate limits (KV/Durable Object counters) on auth and AI routes.
- AI safety: tools validate arguments against the schema; assistant can only act on the open project; prompt-injection text inside transcripts is treated as data.
- Voice cloning only with explicit consent checkbox; watermark/labels for AI-generated media where required.
- GDPR: data export & deletion (Privacy page), DPA with sub-processors (Cloudflare, OpenRouter + routed providers, ElevenLabs, Stripe, Resend).

---

## 16. Key risks & mitigations

| Risk                                            | Mitigation                                                                    |
| ----------------------------------------------- | ----------------------------------------------------------------------------- |
| Browser codec gaps (HEVC/ProRes, Safari quirks) | Probe on import; transcode in Container; test matrix per release              |
| Export speed/memory on mobile                   | Proxies, frame streaming, chunked encode; offer Cloud render                  |
| A/V sync drift                                  | Integer microsecond timeline, audio-clock master, frame-accurate export tests |
| On-device Whisper too slow on phones            | Auto-switch to server transcription by device benchmark                       |
| AI cost overruns                                | Per-task cheap models, caching, spend limits, metering, Haiku-first routing   |
| Assistant making wrong edits                    | Typed tools, preview + one-click undo, eval suite                             |
| TanStack AI is young                            | Keep a thin adapter (`aiCall`) so the transport can be swapped                |
| Scope creep                                     | Ship MVP at ~week 16, then AI tools by usage data                             |

---

## 17. Decisions needed from you

1. **MVP scope**: confirm MVP = Phases 0–3 + basic projects/library/billing, or ship something smaller first?
2. **Voice/TTS provider**: ElevenLabs (recommended) or another?
3. **Pricing**: Free/Pro/Team prices, AI minutes per plan, overage policy.
4. **Collaboration**: is single-editor-with-comments OK for v1 (real-time co-editing in v2)?
5. **Domains & brand**: final name check (trademark/domain) for Frameloom.
6. **Team**: who is building (you + me, or more engineers)? This changes the timeline.

## 18. Next step

Start **Phase 0**: scaffold the monorepo with TanStack Start on Cloudflare, port the design tokens and shadcn components, set up D1/R2/Better Auth, and deploy the app shell (Home + sidebar, dark/light) to a preview URL.
