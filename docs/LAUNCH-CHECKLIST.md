# Launch checklist (public beta)

✅ done and covered by tests · 🟡 needs an account, a key or a decision · ⬜ not started

## Product

- ✅ Editor, captions, AI assistant, creative tools, workspace, AI tools, accounts, billing, teams (phases 1–7)
- ✅ Marketing page (`/welcome`), help center (`/help`), Get started checklist and editor tour
- ✅ Installable app (manifest, icons, offline page)
- ✅ Cloud render: server-side export in Cloudflare Containers (headless Chrome running the editor's export engine) for long or 4K exports and weak devices, Pro and Team (`e2e/cloud-render.spec.ts`, RUNBOOK §7)
- 🟡 Cloud render in production: Workers Paid plan (Containers), Docker on the machine that runs `pnpm deploy`, and one real 10-minute 1080p render to check speed on `standard-4`
- 🟡 Terms of service and privacy policy pages: need your legal text. Link them from `/welcome` and sign-up.
- ✅ Motion graphics: 8 templates the AI fills in (script to video, assistant) and a Graphics panel (`e2e/graphics.spec.ts`)
- 🟡 Brand logos in motion graphics (Simple Icons) are third-party trademarks: add a line to the terms that users are responsible for logos they use, and honour takedown requests by removing a slug from `packages/engine/src/motion/icons.ts`

## Quality

- ✅ Accessibility: automated WCAG 2.1 AA scan of every main page in dark and light themes (`e2e/a11y.spec.ts`)
- ✅ Performance budgets: engine (`packages/engine/src/perf.test.ts`) and production build (`pnpm --filter web perf`). Editor interactive 0.8 s (budget 2.5 s). Timeline holds 60 fps with 200 clips.
- ✅ Memory caps for decoders and images, lower on phones
- 🟡 Real devices: tests use emulated desktop and phone viewports. Before launch, try an iPhone (Safari), a mid-range Android (Chrome) and a low-end laptop: import, edit, captions, export.

## Security

- ✅ Security headers and CSP, framing blocked, HSTS on HTTPS
- ✅ Rate limits on sign-in, sign-up, AI, uploads and guest comments
- ✅ Uploads checked by their bytes; media served with safe types inside a sandbox
- ✅ Prompt-injection guard for media and web text in AI prompts
- ✅ Two-step sign-in, session management, data export and account deletion
- ✅ Email confirmation and password reset; email-based shares and invites need a confirmed address (`e2e/account.spec.ts`)
- 🟡 Turnstile on sign-up, if spam sign-ups show up (see RUNBOOK §4)

## Operations

- ✅ Error reporting to Workers Logs; Sentry when `SENTRY_DSN` is set
- ✅ Daily maintenance cron (trash, expired sessions, invites, links, old notifications)
- ✅ Runbook: deploy, secrets, limits, incidents, restore (`docs/RUNBOOK.md`)
- 🟡 Backups: schedule a regular D1 export to the `frameloom-backups` bucket (RUNBOOK, scheduled jobs); nothing in this repository runs it for you
- 🟡 First deploy: D1 id, R2 buckets, `APP_URL`, secrets (RUNBOOK §1)
- 🟡 Keys: AI provider, ElevenLabs, Google sign-in, Resend (needed for email confirmation and password reset), Stripe (live prices and webhook), Sentry
- 🟡 Domain and DNS for `APP_URL`
