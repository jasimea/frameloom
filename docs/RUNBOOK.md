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
| `VISION_BASE_URL` + `VISION_MODEL` (+ optional `VISION_API_KEY`) | Export → "Look": a vision model double-checks key frames. Any OpenAI-compatible endpoint that takes images; free and local with Ollama (`ollama pull qwen2.5vl:3b`, `VISION_BASE_URL=http://localhost:11434/v1`). A deployed Worker can't reach `localhost`, so production needs a hosted endpoint. The geometry layout check in the export dialog needs nothing | "Look" is hidden; the layout check still runs |
| `ELEVENLABS_API_KEY` | AI voiceover and dubbing (Text to Speech permission); cloud transcription (Speech to Text permission). Optional `ELEVENLABS_STT_USD_PER_HOUR` meters transcription cost against the AI budget | AI voice unavailable; captions transcribe on the device |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | "Continue with Google" | email + password only |
| `RESEND_API_KEY`, `EMAIL_FROM` | email confirmation, password reset, invite and notification emails | **effectively required**: people can't confirm their email, so they can't receive shares or accept invites, and can't reset a forgotten password |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAM` | paid plans | billing page says it is not set up |
| `SENTRY_DSN` | error alerts | errors only in Workers Logs |

```bash
wrangler secret put BETTER_AUTH_SECRET    # and so on
pnpm deploy
```

`pnpm deploy` also builds and pushes the cloud render image (`apps/render/Dockerfile`), so the machine you deploy from needs Docker running. Cloud render needs the Workers Paid plan (Containers). See §7.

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
| Cloud render sweep (same cron, and on every Activity refresh) | daily + on read | fails renders whose machine went quiet for 5 min (15 min if still queued) and stops the container; deletes finished render files after 7 days | Workers Logs: `"job":"maintenance"` (`staleRenders`, `expiredRenders`) |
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

Cloud render: Pro and Team only, at most 2 running per workspace, timelines up to 60 minutes, `max_instances` containers in total (`wrangler.jsonc`). Starting one counts against `UPLOAD_LIMITER`.

Other controls: each workspace has a monthly AI spending limit (Settings → AI). Storage, seats and export quality follow the plan. Uploads are checked by their bytes and anything that is not video, audio or image is deleted. Media is served with a safe content type and a sandbox CSP. Text from media and the web is wrapped as untrusted data in every AI prompt.

## 4. Incidents

**Error spike.** Check Sentry, or Workers Logs filtered on `"level":"error"` (field `source` is `server` or `client`). Roll back with `wrangler rollback` if the spike started with a deploy.

**AI provider down or slow.** The assistant and tools show the provider's error and nothing is charged. To switch providers, set `AI_BASE_URL`/`AI_API_KEY`/`AI_MODEL` (any OpenAI-compatible server) or `OPENROUTER_API_KEY`, then deploy. Workspaces keep their model choice if it is still available.

**AI spend running away.** See Settings → Usage per workspace, or query `usage_event` in D1. Lower the workspace's limit, or lower `AI_LIMITER` for everyone.

**Abuse (spam sign-ups, review-link spam, scraping).** Lower `SIGNUP_LIMITER` / `GUEST_LIMITER` and add a WAF rate-limiting rule or a Turnstile challenge on `/api/auth/sign-up/email`. Revoke a review link from the project's Share menu. To remove a user: `wrangler d1 execute frameloom --remote --command "delete from user where email='…'"`; their sessions cascade.

**Stripe and the plan disagree.** Stripe is the source of truth. Re-send the latest `customer.subscription.updated` event from the Stripe dashboard. The webhook is idempotent.

**Leaked secret.** `wrangler secret put <NAME>` with a new value and deploy. Rotating `BETTER_AUTH_SECRET` signs everyone out. Rotate webhook signing secrets in Settings → Integrations.

**Cloud renders failing or stuck.** Workers Logs for the container (filter on the render id) show each stage, `pageerror` and `console` lines from the headless Chrome. Common causes: `APP_URL` is wrong (the machine opens `APP_URL/render/:id`), the image failed to build at deploy, or `max_instances` is reached (jobs wait in `queued`, then fail after 15 min). A render can be cancelled from Activity; that stops its container. People can always export in the browser instead.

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

## 7. Cloud render

Long or heavy exports can run on a server instead of the person's device (export dialog → **Render on: Cloud**).

- **How it works.** `startCloudRender` snapshots the saved project to `renders/<id>/doc.json` and starts a `RenderContainer` (one per job; `src/server/render-container.ts`). The container (`apps/render`) runs headless Google Chrome, which opens `APP_URL/render/<id>#token=…`. That page runs the **same export engine as the editor**, so output matches a browser export. It streams the encoded file to disk (OPFS), uploads it to R2 in 10 MB parts and reports progress. The container exits when the page reports done or failed.
- **Security.** Each job has a random token; only its SHA-256 is stored. The token can read only that job's snapshot and the media it uses, and can write only that job's output. It stops working once the job is done, failed or cancelled. Files download from `/api/renders/<id>/file` for the person who started the render or a workspace admin.
- **Sizing.** `instance_type: standard-4` (4 vCPU, 12 GB RAM). Rendering speed on it hasn't been measured yet; time a 10-minute 1080p render after the first deploy. The containers have no GPU, so Chrome encodes in software. Change `instance_type` / `max_instances` in `wrangler.jsonc`.
- **Local development.** `pnpm dev` doesn't need Docker: jobs wait in `queued` until something opens the runner page (`e2e/cloud-render.spec.ts` does this through `POST /api/dev/render-url`). To run real containers locally, start Docker and run `CONTAINERS=1 pnpm dev`. To try the image on its own:

  ```bash
  docker build --platform linux/amd64 -t frameloom-render apps/render
  docker run --rm -p 8080:8080 frameloom-render
  curl -X POST localhost:8080/run -d '{"url":"http://host.docker.internal:3000/render/<id>#token=<token>"}'
  ```
