# Launch checklist (public beta)

✅ done and covered by tests · 🟡 needs an account, a key or a decision · ⬜ not started

## Product

- ✅ Editor, captions, AI assistant, creative tools, workspace, AI tools, accounts, billing, teams (phases 1–7)
- ✅ Marketing page (`/welcome`), help center (`/help`), Get started checklist and editor tour
- ✅ Installable app (manifest, icons, offline page)
- ⬜ Cloud render (server-side export with FFmpeg in Cloudflare Containers) for long or 4K exports on weak devices. Browser export works everywhere today.
- 🟡 Terms of service and privacy policy pages: need your legal text. Link them from `/welcome` and sign-up.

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
- 🟡 Turnstile on sign-up, if spam sign-ups show up (see RUNBOOK §4)

## Operations

- ✅ Error reporting to Workers Logs; Sentry when `SENTRY_DSN` is set
- ✅ Daily maintenance cron (trash, expired sessions, invites, links, old notifications)
- ✅ Runbook: deploy, secrets, limits, incidents, restore (`docs/RUNBOOK.md`)
- 🟡 Backups: add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repo secrets to turn on `backup.yml`
- 🟡 First deploy: D1 id, R2 buckets, `APP_URL`, secrets (RUNBOOK §1)
- 🟡 Keys: AI provider, ElevenLabs, Google sign-in, Resend, Stripe (live prices and webhook), Sentry
- 🟡 Domain and DNS for `APP_URL`
