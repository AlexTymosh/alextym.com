# Architecture

## Purpose

This project is `alextym.com`, a portfolio website built as a small AI-powered web product.

The website demonstrates:

- a Next.js / React frontend;
- a Python FastAPI backend;
- a RAG-based AI assistant;
- hybrid chat UX with scripted quick prompts, AI/RAG answers, and human handoff;
- streaming responses through Server-Sent Events;
- an interactive resume page with filtered PDF generation;
- a Telegram-based bridge between the visitor and the site owner;
- privacy-aware handling of public professional profile data;
- deployable low-cost architecture.

The site is not only a static portfolio. The main product feature is a hybrid assistant that answers employer-facing questions about the site owner's public professional profile and can escalate to a human when direct contact or confirmation is needed.

---

## Product scope

Implemented public routes:

```text
/          -> home page / product overview
/resume    -> interactive resume + dynamic CV download
/portfolio -> public project catalogue
/chat      -> AI/RAG chat + human handoff
/contact   -> contact form
```

Main navigation currently includes:

```text
Home
Resume
Portfolio
Chat
Contact
```

The canonical public routes are also used by `sitemap.xml`:

```text
/
 /resume
 /portfolio
 /chat
 /contact
```

---

## Frontend application

Site account pages use `/sign-in` and authenticated `/settings` routes.
Settings has separate project, profile, sign-in method and Owner access views.
The project cards have a detailed public variant on `/portfolio` and a compact
variant in Settings. Current per-project grants determine the signed-in user's
available Settings cards. The public catalogue filters the build-generated
registry by each manifest's `catalog.visible` flag; category, technologies and
demo URLs also come from those manifests. Public narrative copy lives in
`frontend/content/portfolio.ts`, with static synthetic screenshots in
`frontend/public/images/portfolio/`. The catalogue does not fetch project data
or require Firebase/Render availability.
Generic `/auth/*` routes handle sessions, linking, profiles and recovery.
The site uses these account routes directly.
The navigation and public Portfolio access notice share client-side account
state from the private, uncached `/auth/profile` response. Logged-in visitors
see their available-project link; public project descriptions stay public.
`/setting` redirects to canonical `/settings`, whose existing guest guard
opens `/sign-in`. Visible account controls use Log In and Log Out.
Account labels fall back to the user's email when no name is available.
The profile editor offers proportional avatar cropping and fit-to-frame before
the existing server validation and image encoding.

The main navigation links to the public `/portfolio` catalogue. Portfolio stays
highlighted on nested project pages that use the website shell. Responsive
navigation wraps before the account label can overflow the header. The project
access guards are independent of catalogue navigation.
The public catalogue has its own canonical URL and sitemap entry, while the
interactive project pages remain protected and `noindex`. Public screenshot
links open static images; they do not open a project session.

Workforce Intelligence uses its own full-page frame at
`/portfolio/workforce-intelligence`. The shared Next.js layout supplies the
document and global CSS, while the Workforce route renders its own navigation
and content landmark. The public catalogue and site pages use the site frame.
The host frame supplies the same black demo bar on Workforce and Fleet routes,
with a link back to `/portfolio` and a short synthetic-data label. The bar uses
`--portfolio-demo-bar-height` to reserve space in Fleet's fixed containers and
Workforce's viewport/sticky navigation. Project styles fall back to zero inset
outside the website host. Returning to the catalogue does not log the user out.

Frontend stack:

```text
Next.js
React
TypeScript
Tailwind CSS
CSS Modules
Node.js / npm toolchain
Playwright for E2E checks
ESLint
```

Important clarification:

```text
Node.js is used for the Next.js frontend toolchain.
The backend is not a Node.js / Express service.
The backend is a separate Python FastAPI application.
```

The home page includes:

- product overview blocks;
- connect/contact entry points;
- embedded YouTube demo through `youtube-nocookie.com`;
- SEO/SMM metadata inherited from the Next.js metadata configuration.

The resume page includes:

- detail level switch: `Concise` / `Detailed`;
- section filter: `Experience`, `Education`, `Training`;
- dynamic PDF download route: `/resume/download?detail=...&sections=...`.

---

## Chat UX

The chat is implemented as a hybrid communication layer.

### Empty chat state

The current UI starts with an assistant intro, a short explanation, and quick-prompt buttons.

Quick prompt labels currently implemented in the frontend:

```text
Give me Alex's 30-second intro
What are Alex's main strengths?
Why hire Alex?
```

These quick prompts use frontend scripted responses. They do not call the AI/RAG endpoint when selected, but their user and assistant messages remain in the visible conversation and can be included in the next AI request's `history`. Each scripted assistant message also carries explicit handoff metadata from project config; the current prompts set `handoffSuggested=false` and `handoffReason=null`.

### Typed message flow

Typed messages follow this path:

```text
Visitor types a message
  -> frontend checks whether an active handoff session exists
  -> if handoff is active, message goes to the handoff message endpoint
  -> otherwise frontend calls POST /api/chat/stream
  -> if streaming fails before any text arrives, frontend falls back to POST /api/chat
  -> frontend reads structured handoff metadata from the completed response
```

The frontend sends the newest visitor, assistant, and owner messages for follow-up and pronoun handling, up to 10 items, 2000 characters per item, and 6000 characters in total. Scripted and model-generated assistant messages use the same history representation; the backend does not depend on where an assistant message was produced. Visible owner replies keep the `alex` frontend role and are serialized as `owner` in AI history and repeat-handoff transcripts. All speakers share the corresponding count and size limits.

The current typed message is sent separately from history. History is conversational context only and is not treated as a source of factual claims.

The frontend does not infer handoff intent from user text, assistant text, or `not_enough_data`. For typed messages, `handoff_suggested` and `handoff_reason` from the backend are authoritative. A handoff card can be dismissed with `Not now`; that dismissal is stored against the triggering assistant message ID, so a later independently suggested handoff can still be shown.

---

## Backend stack

Backend stack:

```text
Python
FastAPI
Pydantic
Uvicorn
OpenAI Python SDK
Qdrant client
Resend SDK
Upstash Redis REST API through HTTP calls
```

Backend entry point:

```text
backend/app/main.py
```

Registered API routers under `/api`:

```text
health
chat
contact
escalation
telegram
```

Current backend layering:

```text
backend/app/api/        -> FastAPI routers and HTTP-level error mapping
backend/app/schemas/    -> Pydantic request/response models and validation limits
backend/app/services/   -> business workflows: chat, contact, escalation, health, Telegram, rate limiting
backend/app/rag/        -> chunking, generated RAG source extraction, retrieval, Qdrant store, prompt building
backend/app/llm/        -> OpenAI Responses API and embeddings clients
backend/app/core/       -> configuration
```

Keep routers thin. Most orchestration belongs in services, and RAG-specific logic belongs in `backend/app/rag/`.

The separate internal `POST /internal/probes/redis` endpoint checks Upstash with
an asynchronous temporary write/read/delete operation. Configure a daily
cron-job.org job to call it with a dedicated secret and send failure/recovery emails. Scheduling
and notifications live outside the backend; ordinary health checks stay independent
of Redis. See [deployment settings](deployment.md#daily-redis-check).

---

## High-level architecture

```mermaid
flowchart LR
    Browser["Browser"] --> Frontend["Next.js frontend<br/>Vercel"]
    Frontend --> ApiRewrite["API rewrite layer<br/>frontend /api routes"]
    ApiRewrite --> Backend["FastAPI backend<br/>Render"]

    Backend --> OpenAIChat["OpenAI Responses API"]
    Backend --> OpenAIEmbed["OpenAI embeddings"]
    Backend --> VectorDB["Qdrant Cloud<br/>vector search"]
    Backend --> Redis["Upstash Redis<br/>rate limits / handoff sessions / TTL"]
    Backend --> Email["Resend email"]
    Backend --> TelegramBot["Telegram Bot API"]

    TelegramBot --> Owner["Owner / developer"]
    Owner --> TelegramBot
    TelegramBot --> Backend

    Backend --> ApiRewrite
    ApiRewrite --> Browser
```

The frontend calls local `/api/...` paths. `frontend/next.config.mjs` creates
the production rewrite from the `BACKEND_ORIGIN` environment variable.

Current rewrite shape:

```text
/api/:path* -> ${BACKEND_ORIGIN}/api/:path*
```

---

## Shared project configuration

Reusable public template settings live in:

```text
config/project.config.json
```

This config contains non-secret project identity, public links, SEO
descriptions, social preview copy, home page copy, language restriction
toggles, quick prompts, resume page labels, resume PDF link visibility, and
disclaimer page text. Assistant labels are derived from owner names.

Local editing is handled through:

```bash
task setup:wizard
```

The wizard loads the existing config, shows editable fields from
`wizard.editableSections`, groups settings by tab, patches changed fields only,
and requires review plus validation before saving. The CLI fallback is available
through:

```bash
task setup:wizard:cli
```

The local GUI wizard intentionally exposes only common template settings.
Contact-form implementation copy and technical honeypot fields remain in
project config for runtime use, but are not shown in the wizard by default.
Resume settings shown in the wizard are limited to the page heading, download
file base name, PDF display name, and PDF link visibility. Resume page intro
text and PDF profile text are derived from `content/public/resume.md`.

Technical site defaults are code-owned rather than wizard-owned: navigation
routes, footer boilerplate, HTML language, page canonical paths, JSON-LD
`Person` type, Open Graph image dimensions, and standard chat handoff/status
messages are derived by the application. Standard assistant boundary answers
and assistant labels are also code-owned and interpolate owner names. The
wizard edits the owner name, canonical website URL, public links, SEO
descriptions, quick prompts, language restriction toggles with read-only
fallback previews, home content, resume PDF link visibility, and disclaimer text.
Long quick-prompt responses and the disclaimer body are edited as multi-line
text in the GUI while the wizard preserves the required JSON config structure.

Do not put secrets, provider credentials, deployment-specific backend hosts, or
private biography data in project config. Deployment hosts stay in provider
environment variables. Public resume and public RAG content stay in:

```text
content/public/resume.md
```

The backend RAG extractor and loaders resolve that file through
`content.publicResumePath` in `config/project.config.json`. Do not add a second
hardcoded resume source path in backend code.

---

## Backend API surface

Implemented backend endpoints:

```text
GET  /api/health/live
GET  /api/health/ready
GET  /api/warmup

POST /api/chat
POST /api/chat/stream

POST /api/contact

POST /api/escalations
POST /api/escalations/{handoff_id}/messages
GET  /api/escalations/{handoff_id}/stream
POST /api/escalations/{handoff_id}/close

POST /api/telegram/webhook
```

---

## Chat and RAG flow

```text
POST /api/chat or POST /api/chat/stream
  -> ChatRequest validation
  -> daily rate limit
  -> prompt-injection phrase checks
  -> explicit handoff request check
  -> unsupported-language check
  -> private-data request check
  -> greeting/help/assistant-intro/social acknowledgement shortcut checks
  -> deterministic question and subject resolution
  -> optional structured LLM contextualization for ambiguous owner-related follow-ups
  -> clarification or scope response when no retrieval question is available
  -> standalone retrieval question
  -> Qdrant retrieval
  -> prompt building with separated system/context/question
  -> OpenAI Responses API answer
  -> structured ChatResponse or SSE events
```

The resolved standalone question is used for retrieval, prompt construction, and answer-confidence calculation. Conversation history remains a separate context input.

Question resolution owns only subject and conversation disambiguation. An
explicit, self-contained owner question is passed through unchanged; a
deterministic pronoun or second-person resolution replaces only that subject
reference. Topic intent, source scope, personal-development boundaries, and
requested case sections are classified once by the RAG query router. The chat
layer does not maintain a second set of topic-expansion rewrites.

The ambiguous-follow-up path uses a dedicated `QuestionContextualizer` dependency,
separate from the final-answer client contract. Its OpenAI adapter calls
`responses.parse` with the `ContextualizedQuestion` Pydantic model, so intent,
standalone question, confidence, and reason are enforced by provider structured
output before routing consumes them. Production adapters share one Responses API
client, while tests can replace answer generation and contextualization independently.

If an ambiguous short continuation cannot be resolved reliably, the chat asks for clarification before retrieval and does not suggest handoff. A successful empty retrieval returns the insufficient-data response. A provider or collection-contract failure returns a distinct temporary-unavailable response, with no unsupported knowledge claim and no automatic handoff suggestion.

`/api/health/ready` uses a cached read-only Qdrant contract probe. It validates
the canonical runtime vector schema, required keyword indexes, point availability,
and expected public source groups. `/api/health/live` remains provider-free.

The current runtime RAG path is:

```text
query routing by subject intent, source scope, and requested case section
  -> query expansion
  -> OpenAI query embedding
  -> broad Qdrant candidate search with strict source filters only
  -> case-study queries: group candidates by case_id and select one case
  -> case-study queries: retrieve a broad section pool inside the selected case
  -> heuristic and keyword reranking with requested-section bonuses
  -> final result limit
  -> prompt context with compressed answer facts where available
```

Topic, tag, and section hints influence embedding and reranking but are not
mandatory Qdrant filters. This prevents a broad phrase such as `service` or
`limitations` from excluding the relevant source before ranking. Exact
`source_group` and `case_id` selectors remain strict payload filters.

### RAG release verification boundary

Release verification reuses production contracts instead of maintaining a
second retrieval implementation:

```text
RagCollectionContract
  -> runtime search
  -> readiness
  -> read-only pre-deploy collection probe

canonical retrieval and answer eval cases
  -> small committed canary selection manifest
  -> direct retrieval canaries
  -> deployed JSON and SSE canaries
```

The pre-deploy gate runs free CI, the read-only collection probe, focused direct
retrieval canaries, and the complete live retrieval and answer suites. It does
not ingest, delete, or activate Qdrant data. After backend deployment, the same
selected questions are sent through both public chat transports; their source
attribution and structured response fields must agree. The final operational
gate requires the protected metrics endpoint to expose the RAG retrieval metric
and report no collection-contract or vector-search errors.

Release reports contain check names, public case IDs, counts, and status only.
They do not contain prompts, answer text, retrieved context, or credentials.

---

## Human handoff architecture

```mermaid
sequenceDiagram
    participant V as Visitor
    participant UI as Next.js chat UI
    participant API as FastAPI backend
    participant R as Upstash Redis
    participant TG as Telegram Bot API
    participant O as Owner

    V->>UI: asks for contact
    UI->>API: POST /api/chat/stream
    API-->>UI: handoff_suggested + handoff_reason
    UI-->>V: show consent card
    V->>UI: chooses Connect me with Alex
    UI->>API: POST /api/escalations with transcript and consent
    API->>API: validate consent, honeypot, availability, rate limit
    API->>R: create temporary handoff session with TTL
    API->>TG: send control message + transcript
    UI->>API: GET /api/escalations/{handoff_id}/stream
    O->>TG: reply to handoff message
    TG->>API: POST /api/telegram/webhook
    API->>API: validate webhook secret and owner chat id
    API->>R: store owner reply in temporary session
    API-->>UI: SSE message
    UI-->>V: display owner reply
```

A visitor can send follow-up messages during an active handoff:

```text
browser
  -> POST /api/escalations/{handoff_id}/messages
  -> backend validates active session
  -> backend forwards the visitor message to Telegram
```

A visitor can close the active handoff:

```text
browser
  -> POST /api/escalations/{handoff_id}/close
  -> backend marks the session as closed
  -> new visitor messages return to normal AI chat flow
```

Current handoff states:

```text
idle
waiting_for_alex
connected
closed
error
```

Live handoff availability is configurable by environment variables:

```text
HANDOFF_AVAILABILITY_ENABLED
HANDOFF_AVAILABILITY_TIMEZONE
HANDOFF_AVAILABILITY_START
HANDOFF_AVAILABILITY_END
```

Current defaults:

```text
Europe/London
09:00
21:00
```

---

## RAG instead of fine-tuning

This project uses RAG, not fine-tuning.

Reasons:

- the knowledge base is small and profile-specific;
- updates should be simple;
- facts must remain grounded in reviewed public source content;
- RAG is easier to test with retrieval and answer evals;
- fine-tuning is unnecessary for this portfolio/product scope.

---

## Current non-goals

These are intentionally out of scope for the current implementation:

- user accounts;
- authentication;
- admin panel;
- CMS;
- blog;
- Keycloak;
- SaaS-style multi-tenancy;
- paid tiers;
- local ChromaDB inside the backend container;
- fine-tuning;
- long-term chat history storage.

The project does have temporary handoff session storage through Upstash Redis TTL. This is not intended as a durable chat-history database.

---

## Current implementation checklist

The current architecture is consistent when:

- `/` renders the home page;
- `/resume` renders the interactive resume;
- `/resume/download` generates a PDF from selected filters;
- `/chat` loads the assistant and calls `/api/warmup`;
- quick prompts return scripted responses;
- typed questions use `/api/chat/stream`;
- `/api/chat` works as JSON fallback;
- `/api/contact` validates and sends through Resend;
- `/api/escalations` sends the transcript to Telegram after explicit consent;
- `/api/escalations/{handoff_id}/stream` streams owner replies back to the browser;
- `/api/escalations/{handoff_id}/messages` forwards visitor handoff messages to Telegram;
- `/api/escalations/{handoff_id}/close` closes the handoff session;
- `/api/telegram/webhook` validates Telegram secret token and owner chat id;
- Qdrant is used as an external vector store;
- public knowledge stays separated from private drafts and secrets.


## Managed platform file storage (conditional)

The provider-neutral storage module is shared host infrastructure, not a
SamePlace-specific file store. The finite v3 pilot uses private Standard
EU R2 through a single fixed SQLite Durable Object; account identity is
verified by existing Firebase admission. The host issues bounded signed
read permits, and the browser redeems each once without extra sign-in.
Cloudflare Access protects service operations; the sole public path is
the exact signed read endpoint. The immutable pilot cohort is limited
to one Owner and seven selected members, with self-owned assets only.
No other project or profile behavior changes while the feature is off.
See [activation runbook](runbooks/PLATFORM_FILE_STORAGE_ACTIVATION.md)
and [storage progress](architecture/PLATFORM_FILE_STORAGE_PROGRESS.md).

### One-shot managed storage site diagnostic

The separate version-4 synthetic smoke profile is an operational diagnostic,
not the version-3 finite account release. It shares the real image pipeline,
identity, ingress, EU SQLite/R2 controller and cookie-free signed delivery,
using one fixed diagnostic object in the existing reviewed namespace and
a separate R2 key prefix. One immutable synthetic input and its pinned
variant digests, a fixed 30-minute maximum lease, finite admissions and
durable stop on successful deletion prevent general photo storage.
A separately approved v5 recovery is possible only for expired bootstrap-only
v4 state with zero admissions, usage, emergency and metadata; the same fixed
object archives the original state and rejects subsequent recovery. No reset,
new namespace, or renewal. The existing account object and strict proof-of-bounds review stay unchanged.
See docs/runbooks/PLATFORM_FILE_STORAGE_ACTIVATION.md.

### Pre-staged Owner diagnostic

Two production builds can be prepared with ordinary storage disabled.
A signed, non-media challenge through the website checks that both hosts
agree with the reviewed commit, single Owner, origins and private session.
The operator then collects fresh evidence. One independently signed,
binding-free transaction may hand off an expired, unused v5 window in
the existing EU object. It retains all history and the original policy
identity. Only after verifying the serve deployment does the operator
open a bounded in-memory window on the checked backend process. A restart
returns the host to dormant state. See the storage activation runbook.

An expired unused handoff can be continued once through final-handoff,
only after the exact four-key journal is proven pristine under the original
immutable policy. The retained fifth key prevents a second continuation.
The private local browser operator verifies the real authenticated Owner
settings page before activation, then invokes the existing synthetic cycle
once, checks its terminal result and initiates physical shutdown. The
ordinary account storage release and legacy profile remain unchanged.
