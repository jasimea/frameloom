# Frameloom runbook

How Frameloom runs in production, and what to do when something goes wrong.
Everything is on Cloudflare: one Worker (`apps/web`), D1 (`DB`), R2 (`MEDIA`), Rate Limiting bindings and a Cron Trigger.

## 1. First deploy

```bash
cd apps/web
wrangler d1 create frameloom                     # put the database_id into wrangler.jsonc
wrangler r2 bucket create frameloom-media
wrangler r2 bucket create frameloom-backups      # private; nightly D1 exports
pnpm db:migrate:remote
```

Set `vars.APP_URL` in `wrangler.jsonc` to the public URL (for example `https://app.frameloom.com`). Then set the secrets:

| Secret | Needed for | Without it |
|---|---|---|
| `BETTER_AUTH_SECRET` | sessions (`openssl rand -hex 32`) | **required** |
| `OPENROUTER_API_KEY`, or `AI_BASE_URL` + `AI_API_KEY` + `AI_MODEL` | assistant and AI tools | AI shows "not configured" |
| `ELEVENLABS_API_KEY` | AI voiceover and dubbing | AI voice is unavailable |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | "Continue with Google" | email + password only |
| `RESEND_API_KEY`, `EMAIL_FROM` | invite and notification emails | in-app only; invite links are copied by hand |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAM` | paid plans | billing page says it is not set up |
| `SENTRY_DSN` | error alerts | errors only in Workers Logs |

```bash
wrangler secret put BETTER_AUTH_SECRET    # and so on
pnpm deploy
```

**Never** set `ALLOW_AI_MOCK` in production: it enables the test model and the `/api/dev/*` routes.

Stripe: add a webhook endpoint `https://<APP_URL>/api/stripe/webhook` for `checkout.session.completed`, `customer.subscription.updated` and `customer.subscription.deleted`, and put its signing secret in `STRIPE_WEBHOOK_SECRET`.

R2 lifecycle rules (once):

```bash
wrangler r2 bucket lifecycle add frameloom-backups expire-backups d1/ --expire-days 35
wrangler r2 bucket lifecycle add frameloom-media abort-uploads --abort-multipart-days 2
```

## 2. What runs on its own

| Job | When | What | Where to look |
|---|---|---|---|
| Maintenance (Cron Trigger `17 3 * * *`) | daily, 03:17 UTC | deletes projects in the trash for 30+ days (and their files), expired sessions, sign-in tokens, invites, review links expired 30+ days, read notifications older than 90 days | Workers Logs: `"job":"maintenance"` |
| D1 backup (GitHub Action `backup.yml`) | daily, 02:41 UTC | exports D1 to `frameloom-backups/d1/frameloom-YYYY-MM-DD.sql.gz` | Actions tab; needs `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` repo secrets |
| D1 Time Travel | always | point-in-time restore for the last 30 days | `wrangler d1 time-travel info frameloom` |

Run maintenance by hand: trigger the cron from the Cloudflare dashboard (Worker → Settings → Triggers). On a local test server (`ALLOW_AI_MOCK=1`), `POST /api/dev/maintenance` runs it.

## 3. Limits and abuse controls

Rate limits are in `wrangler.jsonc` (`ratelimits`) and applied in `src/server.ts` and `src/server/limits.server.ts`:

| Limit | Key | Default |
|---|---|---|
| `AUTH_LIMITER` | IP + email, and email alone (sign-in, two-step codes, password change) | 10 / min |
| `SIGNUP_LIMITER` | IP | 30 / min |
| `AI_LIMITER` | user | 60 AI requests / min |
| `UPLOAD_LIMITER` | user | 120 uploads started / min |
| `GUEST_LIMITER` | IP + review link (guest comments), IP (browser error reports) | 20 / min |

Limits are per Cloudflare location and approximate. To change one, edit `wrangler.jsonc` and deploy.

Other controls: each workspace has a monthly AI spending limit (Settings → AI). Storage, seats and export quality follow the plan. Uploads are checked by their bytes and anything that is not video, audio or image is deleted. Media is served with a safe content type and a sandbox CSP. Text from media and the web is wrapped as untrusted data in every AI prompt.

## 4. Incidents

**Error spike.** Check Sentry, or Workers Logs filtered on `"level":"error"` (field `source` is `server` or `client`). Roll back with `wrangler rollback` if the spike started with a deploy.

**AI provider down or slow.** The assistant and tools show the provider's error and nothing is charged. To switch providers, set `AI_BASE_URL`/`AI_API_KEY`/`AI_MODEL` (any OpenAI-compatible server) or `OPENROUTER_API_KEY`, then deploy. Workspaces keep their model choice if it is still available.

**AI spend running away.** See Settings → Usage per workspace, or query `usage_event` in D1. Lower the workspace's limit, or lower `AI_LIMITER` for everyone.

**Abuse (spam sign-ups, review-link spam, scraping).** Lower `SIGNUP_LIMITER` / `GUEST_LIMITER` and add a WAF rate-limiting rule or a Turnstile challenge on `/api/auth/sign-up/email`. Revoke a review link from the project's Share menu. To remove a user: `wrangler d1 execute frameloom --remote --command "delete from user where email='…'"`; their sessions cascade.

**Stripe and the plan disagree.** Stripe is the source of truth. Re-send the latest `customer.subscription.updated` event from the Stripe dashboard. The webhook is idempotent.

**Leaked secret.** `wrangler secret put <NAME>` with a new value and deploy. Rotating `BETTER_AUTH_SECRET` signs everyone out. Rotate webhook signing secrets in Settings → Integrations.

## 5. Restore

**Point in time (preferred, last 30 days):**

```bash
wrangler d1 time-travel info frameloom
wrangler d1 time-travel restore frameloom --timestamp=2026-11-04T03:00:00Z
```

**From a nightly export** (older, or to a fresh database):

```bash
wrangler r2 object get frameloom-backups/d1/frameloom-2026-11-03.sql.gz --remote --file b.sql.gz
gunzip b.sql.gz
wrangler d1 create frameloom-restore
wrangler d1 execute frameloom-restore --remote --file b.sql
# check it, then point database_id in wrangler.jsonc at it and deploy
```

Media in R2 is not versioned. A deleted project's files are gone once the 30-day trash expires, which is by design.

## 6. Checks before each release

`pnpm lint && pnpm typecheck && pnpm test && pnpm e2e && pnpm --filter web perf`. CI runs all of these on every push to `main`.
