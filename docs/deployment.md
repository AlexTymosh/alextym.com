# Deployment

## Deployment goal

Deploy `alextym.com` using low-cost infrastructure while keeping the architecture portable.

Current deployment target:

```text
Frontend: Vercel Free/Hobby
Backend: Render Free
Vector DB: Qdrant Cloud Free
DNS/Registrar: Cloudflare
Email delivery: Resend
Telegram handoff: Telegram Bot API
Temporary handoff state: Upstash Redis TTL
Rate limiting: Upstash Redis when configured, in-memory fallback when unavailable
Keep-alive: UptimeRobot or cron-job.org
```

The source code confirms `/api/*` frontend calls and a `BACKEND_ORIGIN`-driven
rewrite to the backend. DNS provider, hosting tier, Qdrant tier, backend host,
and keep-alive service are deployment choices outside the application code and
must be verified in provider dashboards.

---

## Domain and DNS

Production domain:

```text
alextym.com
```

Registrar / DNS provider:

```text
Cloudflare
```

Expected DNS setup:

```text
alextym.com      -> Vercel
www.alextym.com  -> Vercel / redirect to apex
```

Recommended Cloudflare mode for Vercel records:

```text
DNS Only / grey cloud
```

Reason:

- Vercel manages its own SSL and edge routing;
- proxying Vercel through Cloudflare can create SSL, redirect, cache, and debugging issues;
- Vercel should own frontend routing and TLS unless there is a deliberate reason to proxy.

Use exact DNS values shown by the Vercel dashboard. Do not hardcode example DNS values.

---

## Frontend deployment

Platform:

```text
Vercel
```

Frontend root:

```text
frontend/
```

Frontend checks after deploy:

```text
/
 /resume
 /chat
 /contact
 /resume/download?detail=concise&sections=experience,education
 /api/health/live via rewrite
 /api/health/ready via rewrite
 /api/warmup via rewrite
```

Frontend code should call local `/api/*` paths. It must not call OpenAI, Qdrant, Resend, Telegram, or Redis directly.

### Frontend environment variable

`BACKEND_ORIGIN` is a frontend deployment setting. It is read by `frontend/next.config.mjs` during the Vercel build and is used for `/api/*` rewrites.

For local development, copy the example file:

```bash
cp frontend/.env.example frontend/.env.local
```

Local example:

```env
BACKEND_ORIGIN=http://localhost:8000
```

For Vercel Preview and Production deployments, define the variable in Vercel Project Settings -> Environment Variables:

```text
BACKEND_ORIGIN=https://alextym-backend.onrender.com
```

Reusable template example:

```text
BACKEND_ORIGIN=https://<backend-host>
```

Render-style example:

```text
BACKEND_ORIGIN=https://<render-service>.onrender.com
```

Rules:

- set the variable for the Vercel environments that build the frontend, at minimum `Preview` and `Production`;
- use only the backend origin;
- do not include `/api`, `/health`, `/api/health/live`, or any other path;
- do not use `localhost` in Vercel deployments;
- after changing the variable in Vercel, redeploy the frontend.

Valid:

```text
BACKEND_ORIGIN=https://alextym-backend.onrender.com
```

Invalid:

```text
BACKEND_ORIGIN=http://localhost:8000
BACKEND_ORIGIN=https://alextym-backend.onrender.com/api
BACKEND_ORIGIN=https://alextym-backend.onrender.com/api/health/live
```

### Portfolio Lab development preview

For the original PR #244 development setup, scope the Vercel variables to
Preview and the `feat/portfolio-firebase-identity` branch.
Point `BACKEND_ORIGIN` to the separate Render Free service and set
`PORTFOLIO_LAB_ORIGIN` to the exact HTTPS preview alias. Keep Vercel
Authentication enabled. Both hosts must use the same Firebase dev project
and pinned test Owner UID. Put the Vercel credential in a branch-scoped Secret
and the Render credential in a Render secret file. Do not share the two keys.
For the locked Firebase Admin SDK, set `NODE_OPTIONS=--experimental-require-module`
on this Preview branch and redeploy. See
[Vercel Node.js configuration](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration).

See the [identity verification record](architecture/portfolio-lab-identity-verification.md)
for free-tier limits, service account roles, and remaining test gates.

### Production Firebase access

Fleet VOR Hub and Workforce Intelligence use `PORTFOLIO_LAB_ENABLED=true`
on Vercel and Render. Both hosts use Firebase project `portfolio-lab-dev` and
the same pinned Owner UID. Each host has its own server credential. The public
sign-in page is [alextym.com/sign-in](https://alextym.com/sign-in).

The Owner table queries Firestore identities by document ID. The Vercel role
needs both `datastore.entities.get` and `datastore.entities.list` for that
query. In this project the custom role is **Portfolio Lab Vercel Runtime**
(`PortfolioLabVercelRuntime`). If the query returns `PermissionDenied`, check
this role under **IAM & Admin → Roles → Custom**. To add a missing permission,
open **Edit role → Add permissions**, use the filter above the permissions
table, select the permission and click **Add**, then **Update**. Reload the
Owner table once IAM has applied the change.
[Firestore permissions](https://firebase.google.com/docs/firestore/security/iam)
and [editing custom roles](https://docs.cloud.google.com/iam/docs/creating-custom-roles).

Preferans persists rooms and results on Render. Its existing Render runtime role
must retain `firebaseauth.users.get` and `datastore.entities.get` and include
`datastore.entities.list`, `datastore.databases.get`, `datastore.entities.create`
and `datastore.entities.update`. Query permission is needed even for empty
history/rankings; `databases.get` permits beginning/rolling back a transaction.
Vercel's separate credential cannot supply missing Render permissions. Match
the actual Render service-account principal before editing its existing custom
role; do not replace the credential, grant Owner/Editor or open client rules.
The [Preferans 503 runbook](../portfolio/preferans/docs/HTTP_503_FIRESTORE.ru.md)
records live read-only evidence, the independent SDK fix and post-deploy checks.
The local patch does not apply IAM changes or establish production recovery.

GitHub controls are hidden by default. To enable them later, register a GitHub OAuth App with homepage
`https://alextym.com` and callback
`https://portfolio-lab-dev.firebaseapp.com/__/auth/handler`. In Firebase
**Authentication → Sign-in method → GitHub**, enable the provider, enter the
app's Client ID and Client Secret, then save. Set frontend
`NEXT_PUBLIC_FIREBASE_GITHUB_ENABLED=true` and redeploy after provider setup.
The backend identity policy retains GitHub support independently of this UI flag.
[Firebase GitHub sign-in](https://firebase.google.com/docs/auth/web/github-auth)

To verify project grants, register a visitor in a separate browser profile.
Sign in as the Owner and open [Access management](https://alextym.com/settings/access).
Set one project to **View** and click **Save access**. On the visitor's account
page, click **Refresh access** and open that project. Check that the other
project still denies access. Select **No Access** and save to verify revocation.

After deploying the account settings update, set Firebase's password reset
email action URL to `https://alextym.com/auth/action`. In Firebase Console,
open **Authentication → Templates → Password reset**, edit the template,
choose **Customize action URL**, enter the URL and save. Request a fresh reset
email and verify its complete flow on the site. This enables the branded reset
page with password confirmation for new emails.
[Custom Firebase email actions](https://firebase.google.com/docs/auth/custom-email-handler)

Account settings live at `/settings`. Its profile and sign-in methods
sections use `/settings/profile` and `/settings/connections`. The public
`/portfolio` page lists projects for visitors. Protected project pages and
APIs continue to check the session and project grant independently.
OAuth provider callbacks use Firebase's `/__/auth/handler` endpoint.

The `/setting` alias redirects to `/settings`; guests are sent to `/sign-in`.
Visible controls use **Log In** and **Log Out** while the login URL stays
`/sign-in`. The application accepts passwords of 8–128 characters. Keep the
Firebase Authentication password policy minimum at eight characters when
rolling out this policy so that Firebase and application validation agree.

### Reusing the template

Before deploying a reused template, update public project settings locally:

```bash
task setup:wizard
task config:check
task ci
```

The setup wizard edits only committed non-secret project config. It does not set
Vercel, Render, Qdrant, Resend, Telegram, Upstash, or OpenAI secrets. Configure
those values in provider dashboards. The wizard runs only on `127.0.0.1`, groups
settings by tab, requires `Review & Save` validation before writing changes, and
can be stopped with `Finish setup` after setup.
It exposes reusable public template values only. Navigation routes, footer
boilerplate, canonical page paths, Open Graph image dimensions, and standard
chat handoff/status messages are generated by the application.
Language restriction toggles, read-only system fallback previews, quick
prompts, resume PDF link visibility, and the full disclaimer body are handled
through the local wizard before deployment. Resume profile text is derived from
`content/public/resume.md`.

---

## Vercel rewrites

Files:

```text
frontend/next.config.mjs
frontend/vercel.json
```

Rewrite implementation:

```text
frontend/next.config.mjs reads BACKEND_ORIGIN
/api/:path* -> ${BACKEND_ORIGIN}/api/:path*
```

`frontend/vercel.json` is intentionally not used for backend rewrites. It must
not contain a hardcoded backend deployment host.

Expected `frontend/vercel.json` shape:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json"
}
```

Benefits:

- frontend code does not need to know the backend host;
- production URLs stay clean;
- CORS complexity is reduced;
- backend hosting can be changed by updating `BACKEND_ORIGIN` in Vercel and
  redeploying the frontend.

Safety check:

```bash
task deployment:check
```

This check fails if rewrites are reintroduced into `frontend/vercel.json`, or if
Vercel builds would not fail fast when `BACKEND_ORIGIN` is missing.

Safe rollout order for an existing live site:

1. Deploy or verify the backend first.
2. Confirm the backend health endpoint works directly.
3. Set `BACKEND_ORIGIN` in Vercel for the relevant environments.
4. Redeploy the frontend with the environment variable present.
5. Verify `/api/health/live`, `/api/health/ready`, and `/api/warmup` through the
   frontend domain.

Fallback option:

```text
api.alextym.com + strict backend CORS configuration
```

Use this only if Vercel rewrites create timeout, buffering, or SSE instability.

---

## Backend deployment

Current backend platform:

```text
Render
```

Backend root / build context:

```text
repository root
```

Backend must be Docker-ready.

Required files:

```text
content/public/resume.md
config/project.config.json
backend/Dockerfile
.dockerignore
backend/pyproject.toml
backend/uv.lock
```

The backend must not rely on local persistent storage for production state.

Do not store important production state in:

- local ChromaDB;
- SQLite database on local disk;
- local vector files;
- uploaded private biography;
- generated embeddings on local disk;
- Telegram handoff sessions.

Reason: free / low-cost hosting filesystems are not suitable for important durable state. Temporary handoff state is externalised to Upstash Redis TTL when configured.

---

## Render Free cold-start risk

Render Free can spin down after inactivity.

Risk:

```text
visitor opens chat
  -> frontend calls /api/warmup
  -> Vercel rewrite waits for backend
  -> Render backend cold-starts
  -> first response is delayed
```

Mitigations:

1. External keep-alive monitor:
   - UptimeRobot or cron-job.org;
   - ping `/api/health/live`;
   - interval: 5-15 minutes;
   - optionally limit to expected usage hours.

2. Frontend warm-up:
   - `/chat` calls `/api/warmup` on load;
   - the UI shows a warm-up status;
   - the assistant can still try to respond if warm-up fails.

3. Lightweight backend image:
   - `python:3.12-slim-bookworm`;
   - no heavy local ML libraries;
   - external Qdrant vector store;
   - no local embedding store.

4. Migration fallback:
   - move backend to a paid Render plan or another host if cold starts become unacceptable.

---

## Dockerfile

The current backend Dockerfile uses:

```dockerfile
FROM python:3.12-slim-bookworm

COPY --from=ghcr.io/astral-sh/uv:0.11.16 /uv /uvx /bin/

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_CACHE=1 \
    PATH="/app/.venv/bin:$PATH"

WORKDIR /app

COPY backend/pyproject.toml backend/uv.lock ./
COPY backend/app ./app
COPY config ./config
COPY content/public ./content/public

RUN uv sync --frozen --no-dev

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
```

Do not add system packages unless required.

---

## Backend environment variables

Backend variables currently supported by code:

```text
APP_NAME
ENVIRONMENT
FRONTEND_ORIGIN

OPENAI_API_KEY (legacy migration only)
RAG_OPENAI_API_KEY
WORKFORCE_OPENAI_API_KEY
SAMEPLACE_OPENAI_API_KEY
OPENAI_EMBEDDING_DIMENSIONS
OPENAI_MAX_OUTPUT_TOKENS
OPENAI_REASONING_EFFORT

QDRANT_URL
QDRANT_API_KEY
QDRANT_COLLECTION
QDRANT_VECTOR_MODE
QDRANT_QUERY_VECTOR_NAME

RAG_TOP_K
RAG_SCORE_THRESHOLD

RESEND_API_KEY
CONTACT_TARGET_EMAIL
CONTACT_FROM_EMAIL

TELEGRAM_BOT_TOKEN
TELEGRAM_OWNER_CHAT_ID
TELEGRAM_WEBHOOK_SECRET
TELEGRAM_WEBHOOK_URL

UPSTASH_REDIS_REST_URL
UPSTASH_REDIS_REST_TOKEN
REDIS_PROBE_TOKEN
ESCALATION_SESSION_TTL_SECONDS

HANDOFF_AVAILABILITY_ENABLED
HANDOFF_AVAILABILITY_TIMEZONE
HANDOFF_AVAILABILITY_START
HANDOFF_AVAILABILITY_END

RATE_LIMITING_ENABLED
CHAT_DAILY_LIMIT_PER_IP
CONTACT_DAILY_LIMIT_PER_IP
ESCALATION_DAILY_LIMIT_PER_IP
ESCALATION_MESSAGE_DAILY_LIMIT_PER_IP
```

Default values in code include:

```text
OPENAI_EMBEDDING_DIMENSIONS=1536
OPENAI_MAX_OUTPUT_TOKENS=600
OPENAI_REASONING_EFFORT=low

QDRANT_COLLECTION=alex_public_knowledge
QDRANT_VECTOR_MODE=single
QDRANT_QUERY_VECTOR_NAME=body_dense

RAG_TOP_K=6
RAG_SCORE_THRESHOLD=0.4

RATE_LIMITING_ENABLED=true
CHAT_DAILY_LIMIT_PER_IP=50
CONTACT_DAILY_LIMIT_PER_IP=5
ESCALATION_DAILY_LIMIT_PER_IP=3
ESCALATION_MESSAGE_DAILY_LIMIT_PER_IP=30
ESCALATION_SESSION_TTL_SECONDS=7200

HANDOFF_AVAILABILITY_ENABLED=true
HANDOFF_AVAILABILITY_TIMEZONE=Europe/London
HANDOFF_AVAILABILITY_START=09:00
HANDOFF_AVAILABILITY_END=21:00
```

The committed `.env.example` may intentionally use different starting values for some public limits, for example a higher handoff limit. Production values should be set deliberately in the hosting dashboard.

Rules:

- never commit real `.env`;
- Model IDs are defined in `backend/app/core/ai_models.py`: RAG answer,
  RAG context, Workforce and SamePlace use GPT-6.1 Terra; embeddings use
  text-embedding-3-small. Model-name environment variables are not read.
  Confirm the live embedding model and dimension before deploying; changing
  an embedding model requires a separate reviewed reindexing migration.
- Store independent OpenAI project credentials only on the backend host.
  Add all three dedicated keys together, before merging the migration.
  If every dedicated variable is absent, the legacy key may be used during
  migration; once any dedicated variable is present, missing/empty keys
  disable the corresponding integration. No automatic cross-project retry.
  Preserve the SamePlace assistant opt-in and keep the old key until the
  rollback window closes. Disable the legacy bridge in ai_models.py later.
- keep `.env.example` current;
- store secrets in the backend hosting provider dashboard;
- do not expose backend secrets through frontend variables;
- do not use `NEXT_PUBLIC_*` for Telegram, Redis, Resend, OpenAI, or Qdrant secrets.

---

## Health and warm-up endpoints

Current endpoints:

```text
GET /api/health/live
GET /api/health/ready
GET /api/warmup
```

Current behaviour:

- `/api/health/live` returns `{"status":"alive"}`;
- `/api/health/ready` performs a cached read-only Qdrant collection-contract
  check and returns HTTP 503 when that configured contract is not ready;
- `/api/warmup` returns lightweight app/environment readiness metadata;
- liveness and warmup call no providers; readiness calls only Qdrant and does not
  generate embeddings or mutate collection data.

Current readiness fields:

```text
status
app
environment
vector_db
llm_config
contact_email
```

Current readiness status values:

```text
status: ready | not_ready
vector_db: ready | not_ready | not_configured
llm_config: configured | not_configured
contact_email: configured | not_configured
```

---

## Daily Redis check

Use a separate daily [cron-job.org](https://cron-job.org/en/) job to exercise Redis
and receive failure/recovery emails. This also creates regular Redis activity.
Keep the existing frequent Render keep-alive job pointed at `/api/health/live`.

After deploying the probe endpoint:

1. Keep `UPSTASH_REDIS_REST_URL` (HTTPS) and `UPSTASH_REDIS_REST_TOKEN` configured
   on the backend. Add `REDIS_PROBE_TOKEN` with a dedicated random secret of at least
   32 random bytes. An empty probe token disables the endpoint. Do not reuse a
   provider, Telegram, or metrics token.
2. Create a job for `https://<backend-host>/internal/probes/redis`, method `POST`,
   empty body. Use the direct backend URL because frontend rewrites cover `/api/*`.
   Set the custom header `Authorization: Bearer <REDIS_PROBE_TOKEN>`; keep the
   secret out of the URL and job title.
3. Schedule it once daily, for example at 09:00 in `Europe/London`, with a 30-second
   request timeout. Enable email notifications on the first failure, recovery,
   and automatic job disabling.
4. Run a manual test and check for HTTP `200` with `{"status":"ok"}` in job history.
   Verify alerts with a temporary test job using an incorrect probe token (`403`),
   then correct that job's token and verify recovery before removing the test job.
   A manual test alone does not establish that scheduled email delivery works.

The backend uses three Redis commands per successful run (about 90 per 30 days).
Its temporary key expires after 60 seconds if cleanup cannot finish. Probe logs contain
only the result, a bounded failure category, and elapsed time. A `503` means the
Redis check failed; `403` or `404` means probe authorization/configuration needs
attention. A timeout or connection failure can also mean the backend is asleep or
unreachable. See the [API contract](api-contract.md#internal-redis-probe).

Daily checks can take up to a day to notice a new failure. They test basic Redis
access, not the full handoff workflow, and do not restore an already archived
database. Notifications depend on cron-job.org and email delivery. No QStash,
Grafana change, backend scheduler, or paid plan is needed for this setup.

---

## Resend setup

Backend variables:

```text
RESEND_API_KEY
CONTACT_TARGET_EMAIL
CONTACT_FROM_EMAIL
```

Rules:

- `CONTACT_FROM_EMAIL` must use a verified Resend sender/domain/subdomain;
- the frontend must never receive `RESEND_API_KEY`;
- the sender address must belong to the verified sending domain;
- the submitter email is used as `reply_to`, not as the sender.

Contact smoke test:

```powershell
$body = @{
  name = "Test User"
  email = "test@example.com"
  message = "Contact form smoke test."
  company_website = ""
} | ConvertTo-Json

Invoke-RestMethod `
  -Uri "https://alextym.com/api/contact" `
  -Method Post `
  -ContentType "application/json" `
  -Body $body
```

---

## Telegram live handoff setup

The visitor stays on `/chat`.

After explicit consent:

```text
frontend sends the current transcript to POST /api/escalations
  -> backend checks availability, honeypot, rate limit, consent, and size limits
  -> backend stores a temporary handoff session in Upstash Redis TTL when configured
  -> backend sends a Telegram control message and transcript
  -> frontend opens GET /api/escalations/{handoff_id}/stream
  -> owner replies in Telegram by replying to a handoff message
  -> Telegram sends the update to POST /api/telegram/webhook
  -> backend validates secret token and owner chat id
  -> backend stores the owner reply in Redis TTL
  -> browser receives the owner reply through SSE
  -> visitor messages during handoff go to POST /api/escalations/{handoff_id}/messages
  -> backend forwards visitor messages to Telegram
```

Required variables:

```text
TELEGRAM_BOT_TOKEN
TELEGRAM_OWNER_CHAT_ID
TELEGRAM_WEBHOOK_SECRET
TELEGRAM_WEBHOOK_URL

UPSTASH_REDIS_REST_URL
UPSTASH_REDIS_REST_TOKEN
ESCALATION_SESSION_TTL_SECONDS
ESCALATION_DAILY_LIMIT_PER_IP
ESCALATION_MESSAGE_DAILY_LIMIT_PER_IP
```

Detailed setup:

```text
docs/telegram-handoff-setup.md
```

The Telegram bot token and Upstash token are backend-only secrets.

---

## Qdrant setup

Required variables:

```text
QDRANT_URL
QDRANT_API_KEY
QDRANT_COLLECTION
```

Optional vector-mode variables:

```text
QDRANT_VECTOR_MODE=single
QDRANT_QUERY_VECTOR_NAME=body_dense
```

Supported vector modes:

```text
single
named
```

Named dense vectors supported by code:

```text
title_dense
body_dense
summary_dense
```

Current query vector name default:

```text
body_dense
```

Run generated RAG extraction and ingestion:

```bash
task rag:extract-resume
task rag:ingest:generated
```

Compatibility alias:

```bash
task rag:ingest
```

This alias uses the current generated resume ingestion path. The legacy
`backend/knowledge/` has been removed and must not be reintroduced as a public
knowledge source.

---

## RAG release gate

Run the mandatory pre-deploy gate against the same backend `.env` and Qdrant
collection or alias that the release will use:

```powershell
task rag:release:predeploy
```

This command stops on the first failed gate and runs:

1. all free repository, backend, frontend, RAG, and Docker checks;
2. the shared read-only Qdrant collection contract;
3. focused direct retrieval canaries selected from canonical eval cases;
4. the complete live retrieval suite with no allowed failures;
5. the complete live answer suite with no allowed failures.

The command may call OpenAI and Qdrant and therefore may incur cost. It does not
deploy code, ingest vectors, delete points, or activate an alias. Any required
ingestion or alias activation is a separate reviewed operation and must finish
before this gate.

After the verified backend revision is deployed, test the public frontend rewrite
and both chat transports:

```powershell
task rag:release:postdeploy -- --base-url https://alextym.com
```

The post-deploy command first requires `/api/health/ready` to report a configured
LLM and a ready vector database. It then sends two public canaries through both
`/api/chat` and `/api/chat/stream`. Answers are evaluated independently, while
source attribution and structured metadata must be equal across JSON and SSE.

Immediately after the canaries, query the protected metrics endpoint on the
backend origin:

```powershell
task rag:release:metrics -- --base-url https://<backend-host>
```

The command reads `METRICS_TOKEN` from the backend `.env`; do not pass the token
on the command line. It requires `portfolio_rag_retrievals_total` to exist and
requires cumulative `collection_contract` and `vector_search` errors to remain
zero for the deployed process. A non-zero value is a failed release signal, not
an allowed warning.

All release reports are written under ignored `.tmp/evals/`. They contain public
case IDs and bounded results only, not model answers, prompts, retrieved context,
or credentials.

---

## Production smoke checklist

Run after every deployment that touches frontend routing, backend API, provider configuration, or environment variables.

### HTTP checks

```powershell
Invoke-RestMethod "https://alextym.com/api/health/live"
Invoke-RestMethod "https://alextym.com/api/health/ready"
Invoke-RestMethod "https://alextym.com/api/warmup"
```

Expected readiness shape:

```text
status: ready
app: ready
environment: <environment>
vector_db: ready | not_ready | not_configured
llm_config: configured | not_configured
contact_email: configured | not_configured
```

### Browser checks

```text
/
 /resume
 /chat
 /contact
```

For Portfolio Lab, deploy matching frontend and backend commits with
`PORTFOLIO_LAB_ENABLED=true` on both hosts, the same Firebase project and
Owner UID, and both project enable flags as needed. Lab-enabled demos use
project grants. Test registration, zero-grant access, grant changes and direct
backend denial in the isolated development services before production cutover.
Facebook is displayed when `NEXT_PUBLIC_FIREBASE_FACEBOOK_ENABLED=true` was
set at build time and its Firebase provider has been configured.
The generic `/api/*` backend rewrite is a fallback so the Fleet BFF route
handles its session cookie before the remaining API requests reach Render.

### Functional checks

- ask one AI/RAG chat question;
- verify quick prompts return scripted frontend responses;
- trigger the handoff prompt and verify Telegram receives a control message and transcript;
- confirm the Telegram notification contains a `Handoff ID`;
- reply in Telegram and verify the reply appears in `/chat`;
- send a new visitor message from `/chat` while handoff is active and verify it arrives in Telegram;
- close the handoff from the UI and verify new messages return to AI mode;
- submit a contact form smoke test;
- check Render logs for unexpected 5xx errors;
- check Resend logs if contact delivery fails;
- check Telegram delivery and webhook logs if escalation fails.

---

## Migration path

Backend hosting must be replaceable.

Migration from Render to another backend host should require only:

- deploy the same Docker image;
- copy backend environment variables;
- verify `/api/health/live`;
- verify `/api/health/ready`;
- verify `/api/warmup`;
- verify `/api/chat` and `/api/chat/stream`;
- verify `/api/contact`;
- verify `/api/escalations`;
- verify `/api/escalations/{handoff_id}/stream`;
- verify `/api/escalations/{handoff_id}/messages`;
- verify `/api/escalations/{handoff_id}/close`;
- verify `/api/telegram/webhook`;
- update the Vercel `BACKEND_ORIGIN` frontend environment variable;
- redeploy frontend;
- test chat, contact form, and Telegram live handoff.

No frontend code changes should be required if the `/api/*` contract remains stable.

---

## Deployment checklist

Cloudflare:

- [ ] Use Cloudflare DNS.
- [ ] Keep Vercel records DNS Only unless intentionally testing proxy mode.
- [ ] Verify apex and `www` behaviour.

Vercel:

- [ ] Connect GitHub repository.
- [ ] Use `frontend/` as project root.
- [ ] Set `BACKEND_ORIGIN` to the backend origin, for example
      `https://<backend-host>`.
- [ ] Verify the frontend build can read root-level `content/public/resume.md`.
      If the platform isolates the frontend root, switch to a repository-root
      build with frontend install/build commands.
- [ ] Add custom domain.
- [ ] Verify `/`, `/resume`, `/chat`, `/contact`.
- [ ] Verify `/resume/download`.
- [ ] Verify `/api/*` rewrites.
- [ ] Verify SSE through rewrite for chat and live handoff.

Render:

- [ ] Deploy backend Docker image from the repository root using `backend/Dockerfile`.
- [ ] Configure backend environment variables.
- [ ] Verify `/api/health/live`.
- [ ] Verify `/api/health/ready`.
- [ ] Verify `/api/warmup`.
- [ ] Verify logs.
- [ ] Test cold-start behaviour.

UptimeRobot / cron-job.org:

- [ ] Monitor backend `/api/health/live`.
- [ ] Use 5-15 minute interval.
- [ ] Confirm backend stays warm enough during expected usage hours.

Qdrant:

- [ ] Create Qdrant Cloud collection or use configured collection.
- [ ] Configure API key.
- [ ] Set `QDRANT_URL`, `QDRANT_API_KEY`, and `QDRANT_COLLECTION`.
- [ ] Run extraction and ingestion.
- [ ] Test retrieval.

Resend:

- [ ] Verify sending domain/subdomain.
- [ ] Set `RESEND_API_KEY`.
- [ ] Set `CONTACT_TARGET_EMAIL`.
- [ ] Set `CONTACT_FROM_EMAIL`.
- [ ] Smoke test `/api/contact`.

Telegram / Upstash:

- [ ] Create Telegram bot.
- [ ] Start a private chat with the bot.
- [ ] Get `TELEGRAM_OWNER_CHAT_ID`.
- [ ] Set `TELEGRAM_BOT_TOKEN`.
- [ ] Set `TELEGRAM_OWNER_CHAT_ID`.
- [ ] Set `TELEGRAM_WEBHOOK_SECRET`.
- [ ] Set `TELEGRAM_WEBHOOK_URL`.
- [ ] Create Upstash Redis instance.
- [ ] Set `UPSTASH_REDIS_REST_URL`.
- [ ] Set `UPSTASH_REDIS_REST_TOKEN`.
- [ ] Set `ESCALATION_SESSION_TTL_SECONDS`.
- [ ] Register Telegram webhook with the same secret token.
- [ ] Verify `getWebhookInfo`.
- [ ] Smoke test full live handoff.

OpenAI:

- [ ] Set project budget/alerts in OpenAI dashboard.
- [ ] Set the three dedicated OpenAI project keys on Render.
- [ ] Keep application rate limits enabled.
- [ ] Verify chat still works after deployment.

## Website release acceptance (Stage 17)

The evidence matrix and non-destructive verification runbook are in `docs/architecture/site-release-audit-2026-11-09.md` and `docs/runbooks/site-release-verification.md`. Verify the actual Render service and frontend rewrite separately, and record all required external gates before declaring the release done. A Vercel READY state is build/deployment evidence only.

### Conditional managed platform storage

All deployments remain disabled by default. The finite v3 account pilot
uses one fixed EU Durable Object, a private R2 binding, and one dedicated
custom hostname. Access Service Auth protects the exact host except the
explicit /v3/delivery public path override; do not enable workers.dev,
previews, broad Access policies or public R2. Service credentials and
HMAC remain server-only. Existing Firebase admission, immutable reviewed
cohort, and a one-use signed permit enable browser delivery without a
second login or cookies. Upload validation stays on the host.
A new public-path ingress budget review and separate subscription agreement
decision are required; no live cost, jurisdiction, or Access proof is
inferred from successful CI. The v3 release and actor flags, setup,
scope, exact commands and physical emergency stop are documented in
[the activation runbook](runbooks/PLATFORM_FILE_STORAGE_ACTIVATION.md).

### Optional synthetic-only storage diagnostic

Default off. The account-pilot and synthetic-smoke frontend flags
(PLATFORM_STORAGE_ACCOUNT_PILOT_UI and PLATFORM_STORAGE_ACCOUNT_SMOKE_UI)
are mutually exclusive; if both are true no storage UI or BFF route is
available. Render requires the separate OWNER_SYNTHETIC_SMOKE_ESTIMATED_HEADROOM
approval string (or the distinct OWNER_SYNTHETIC_PRISTINE_RECOVERY_ESTIMATED_HEADROOM
for eligible v5 recovery), one Owner hash, and a matching lease of at most 30 minutes.
Never enable intentional paid usage or the legacy storage gateway.
Verify zero Render pipeline spend cap and current free instance/build
headroom before any merge/deploy. Do not set variables until the exact
reviewed CI, native local test, fresh account review and one-time bootstrap
are verified. After the trial, disable both flags and remove the Worker
binding/route even on failure. See the activation runbook.

### Optional prepared Owner window

PFS_PREPARE_OWNER_SMOKE defaults to false on both hosts. No deployment
setting is needed for a normal release. When explicitly preparing the
diagnostic, use one backend process, production-only variables and the
same reviewed main commit on both hosts. Never change host settings under
the short lease. See the [operator procedure](runbooks/PLATFORM_FILE_STORAGE_ACTIVATION.md#prepared-v5-hosts).

The final unused-handoff workflow can be operated with the authenticated
Owner browser prepared before collecting fresh evidence. The local
runner does not read session credentials. It uses the installed Playwright
dependency and Edge on Windows. There is no additional production
service, environment variable or public deployment route.
