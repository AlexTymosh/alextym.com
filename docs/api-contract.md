# API Contract

## Purpose

This document defines the backend API contract for `alextym.com`.

Backend framework:

```text
FastAPI
```

Base path:

```text
/api
```

The FastAPI app registers routers for:

```text
health
chat
contact
escalation
telegram
```

---

## Implemented endpoints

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

## Portfolio Lab identity preview

`GET /api/lab/identity` accepts a Firebase ID token via `Authorization: Bearer`
or a Firebase session cookie via `Authorization: FirebaseSession`. FastAPI
validates the credential and current UID admission. A successful response includes
the verified UID and `Cache-Control: no-store`.

| Status | Meaning |
| --- | --- |
| 200 | Current identity admitted |
| 401 | Credential missing, invalid, expired, disabled or revoked |
| 403 | UID or sign-in credential not admitted |
| 404 | Feature disabled |
| 503 | Admission or configuration unavailable |

Next.js `/auth/session`, `/auth/session/link`, `/auth/identity` and
`/auth/password/reset` use the contracts in the
[identity setup runbook](architecture/portfolio-lab-identity-setup.md).

`POST /auth/session` atomically registers a previously unknown verified UID
before issuing its Lab session. Registration creates no project grants.
Application registration and password-reset validation accept 8–128 characters
without control characters, matching Owner-provisioned initial passwords.
`GET /auth/session` reports `canLink: true` for every valid admitted session,
regardless of the elapsed time since sign-in. `POST /auth/session/reauthenticate`
requires same-origin JSON, an existing admitted cookie and a recent `idToken`
for the same UID from an already admitted sign-in method. It returns 200 with
`authTime` and a refreshed cookie, 400/413 for invalid input, 401 for missing or
invalid credentials, 403 for identity/admission/origin failure and 503 when
admission is unavailable. It never creates users or grants.
`POST /auth/access/grants` accepts `uid`, `projectId`, `role` and `revision`.
It requires a recent pinned-Owner session and same-origin JSON. It returns
200 with revision and expiresAt on an audited update (unchanged grants do not
write), 409 for a concurrent revision, unavailable account or grant requiring
review, and 401/403 for missing or insufficient authentication. Individual
assignment preserves a valid stored expiry; expired or malformed records are
not silently renewed. Use Bulk access for explicit expiry choices. Revocation
of an active/expired grant clears expiry.

`POST /auth/access/user-details` is an Owner-only read-only endpoint for one UID.
`POST /auth/access/overview` accepts exactly `uids` and `projectIds` arrays of
unique validated UIDs and registered project IDs (maximum 201 users and 1,000
pairs). Both use an admitted pinned-Owner session, same-origin JSON and private
no-store responses. Overview has a 64 KiB body limit and returns `observedAt`
(epoch milliseconds) and `cells` containing `uid`, `projectId`, `role`, `state`
and `expiresAt`. States are Owner, Assigned, Expired, Revoked, None or Invalid.
These read-only snapshots never authorize operations. No request writes data.
Disabled Lab returns 404, missing session 401, non-Owner or invalid origin 403,
invalid input 400, oversized input 413, and unavailable reads 503. Missing user
details return 404. A missing grant is not a failed read. Workforce uses the
mounted project-role policy (View, Test, Admin); operation-specific checks apply
independently.

`POST /auth/access/organization` accepts exactly `uid`, `groups`, `tags`, and
`revision`. The Owner must have a current recently authenticated session and
use same-origin JSON (8 KiB limit). Up to 8 groups and 12 tags, each at most 40
characters after normalization, are allowed. Duplicate labels within each
list are rejected case-insensitively. Returns 200 with `organization` (including
its revision), 400/413 for invalid input, 401/403 for session/origin/Owner failure,
404 for a missing Auth account or disabled Lab, 409 for stale or invalid data,
and 503 for storage failure. Writes only organization metadata and its audit
event in one transaction; unchanged saves do not write. Groups and tags confer
no permissions. Responses are private and no-store.

`POST /auth/access/bulk` accepts `{action: "preview", input}` or
`{action: "apply", input, expected}`. Input contains `projectId`, `uids` (1–20
unique UIDs), `role`, `expiry` (`keep`, `permanent`, `until`), and `expiresAt`
(epoch milliseconds or null). Preview returns `rows` containing `before`
(`uid`, `role`, `state`, `expiresAt`, `revision`), `after` (`role`, `expiresAt`)
and `changed`. Apply requires the exact reviewed `before` rows, recent Owner
login and revalidation of all recipients/grants in a single transaction.
Returns `changed` count; 409 means no changes were applied (stale, invalid,
unavailable or expired plan). A 503/network failure can have an ambiguous
outcome; inspect fresh grants and audit before any new operation. Revocation
requires `permanent` and null expiry. Temporary expiry must be 1 minute to
365 days ahead. A malformed grant or implicit Owner target cannot be changed.
Existing grant authorization and expiry policies remain unchanged.

`POST /auth/access/audit` accepts exactly `{}` and returns `events` (up to 50
project-grant and organization event summaries), `omitted` and `limited`.
The endpoints require the existing Lab feature gate, admitted pinned Owner,
same-origin JSON (32 KiB bulk, 128-byte audit), and private no-store responses.
They return 404 disabled, 401 missing session, 403 insufficient permission or
origin, 400 invalid input, 413 oversized input, and 503 unavailable storage.
Audit and preview never write or authorize other requests.

`POST /auth/access/lifecycle` accepts exactly `uid`, `action`, `revision` and
`confirmed: true`. Actions are `suspend`, `restore` and `revoke_sessions` (require
new platform sign-in). Requires an admitted pinned Owner with recent login,
same-origin JSON (1 KiB maximum), an eligible non-Owner UID and matching revision.
Returns 200 with `lifecycle` (`status`, `revision`, `sessionsRevokedAt`), 400/413
for invalid input, 401/403 for missing/insufficient session or invalid origin,
404 for disabled Lab/missing Auth account, 409 for stale/ineligible state and
503 on storage failure. Updates identity admission and audit in one transaction;
never changes grants, Firebase Auth credentials or provider accounts. Both host
admission policies reject credentials whose `auth_time` is at or before the
administrative cutoff. It is platform invalidation at the next admission check,
not immediate transport teardown or global Firebase token revocation.

`GET /auth/profile` returns the signed-in user's profile and available photos
from confirmed linked providers. `POST /auth/profile` accepts `firstName`,
`lastName`, `avatarSource`, `revision` and optional `avatarData`. It requires
a valid current session and same-origin JSON. The server selects the UID from
the session. Names are limited to 80 characters each. Uploaded PNG, JPEG and
WebP images are decoded, stripped of metadata and resized to a 256-pixel WebP.
The resulting image is limited to 100 KB. Each write rechecks admission and
the profile revision in a Firestore transaction. Concurrent changes, malformed
stored revisions, or exhausted safe-integer revisions return 409. An unchanged
uploaded photo must have a valid stored legacy WebP fallback in that same
transaction; otherwise supply a new image (400). Explicit provider photo choices
are matched to the active, approved provider subject in the identity snapshot.
The self-edit merges only profile fields, preserving administrative and other
server-owned fields. A valid dormant storage pointer is left untouched for an
unchanged upload; photo replacement or removal invalidates it. The client cannot
supply an asset pointer and the read projection remains legacy-only.
The existing Firestore quota circuit protects the save transaction; it is not
a hard account-wide storage spending limit. Profiles return `Cache-Control: no-store`.
The profile's `displayName` uses the available name or falls back to email.
The browser's avatar editor accepts local JPEG, PNG and WebP files up to
20,000,000 bytes and 64 megapixels. It respects camera orientation and scales
the working copy to at most 4 megapixels and 4096 pixels per edge. Cropping
and fitting the complete photo preserve the source proportions. Saving the
profile sends only the applied 320-by-320 PNG as `avatarData`. The original
stays on the device. Server limits apply independently to the submitted image.

Private password setup links use
`/auth/action#uid=…&oobCode=…`. The same page handles Firebase email reset
links through Firebase's single-use action code protocol.

When Lab authentication is enabled, `/api/vor/*` passes through the Next.js
Fleet BFF. Both demos independently enforce current project grants in FastAPI.
`View` permits read methods, `Test` permits ordinary mutations and `Admin`
also permits project configuration and reset operations.

The protected Workforce data core is mounted under `/api/workforce` and uses
the same-origin Workforce BFF for browser requests. See the
[project-owned API contract](../portfolio/workforce_intelligence/docs/api.md)
for versioned mutations, reports and error semantics.

## Internal Redis probe

`POST /internal/probes/redis` is outside the public `/api` prefix and hidden from
OpenAPI. No request body is required. Authenticate with
`Authorization: Bearer <REDIS_PROBE_TOKEN>`.

The probe writes a random value to a unique `system:probe:redis:<id>` key with
a 60-second TTL, reads and compares it, then deletes it. All Redis calls share
a 15-second deadline. Cleanup is attempted within that deadline even on failure;
the TTL removes abandoned keys. Business keys and visitor data are not accessed.

Responses:

- `200`: `{"status":"ok"}` after successful write, read, and deletion;
- `403`: `{"detail":"Forbidden"}` for missing or incorrect authorization;
- `404`: `{"detail":"Not found"}` when `REDIS_PROBE_TOKEN` is empty;
- `503`: `{"detail":"Redis check failed"}` for missing/invalid Redis configuration,
  connection/provider errors, timeouts, value mismatches, or cleanup failure.

An unauthorized or disabled probe makes no Redis calls. Provider details and
credentials are never returned. This endpoint does not affect liveness, readiness,
or warmup responses. Daily scheduling and email alerts are configured in
[cron-job.org](deployment.md#daily-redis-check).

---

## Health: live

Endpoint:

```text
GET /api/health/live
```

Purpose:

- cheap liveness check;
- keep-alive ping target;
- deployment smoke test.

Does not call:

- OpenAI;
- Qdrant;
- Resend;
- Telegram;
- Redis / Upstash;
- other external APIs.

Response:

```json
{
  "status": "alive"
}
```

---

## Health: ready

Endpoint:

```text
GET /api/health/ready
```

Purpose:

- application and Qdrant contract readiness check;
- deploy smoke test;
- manual debugging.

Current behaviour:

- keeps application liveness separate from dependency readiness;
- validates the configured Qdrant collection through a cached read-only probe;
- checks collection status, vector mode/dimensions/distance, required payload
  indexes, non-empty points, and the expected public source groups;
- does not call OpenAI, Resend, Telegram, or Redis;
- returns HTTP 503 when the configured Qdrant contract is not ready;
- does not expose the internal contract error code in the public response.

Response shape:

```json
{
  "status": "ready",
  "app": "ready",
  "environment": "local",
  "vector_db": "ready",
  "llm_config": "configured",
  "contact_email": "configured"
}
```

Possible values:

```text
status: ready | not_ready
vector_db: ready | not_ready | not_configured
llm_config: configured | not_configured
contact_email: configured | not_configured
```

---

## Warmup

Endpoint:

```text
GET /api/warmup
```

Purpose:

- lightweight backend warm-up;
- reduce first chat latency on free / low-cost hosting;
- give frontend a small readiness signal before chat interaction.

This endpoint must not:

- generate LLM responses;
- call Qdrant;
- call Resend;
- call Telegram;
- mutate data.

Response shape:

```json
{
  "status": "warmed",
  "app": "ready",
  "environment": "local"
}
```

---

## Chat JSON fallback

Endpoint:

```text
POST /api/chat
```

Purpose:

- non-streaming chat response;
- frontend fallback if SSE fails before receiving text;
- simpler testing.

Request:

```json
{
  "message": "Tell me about the owner's recent projects",
  "session_id": "optional-session-id",
  "history": [
    {
      "role": "user",
      "content": "Hi"
    },
    {
      "role": "assistant",
      "content": "Hi, I'm the owner's digital assistant."
    }
  ]
}
```

Validation:

```text
message: required, 1-2000 characters
session_id: optional, max 100 characters
history: optional, latest short conversation context
history item role: user, assistant, or owner
history item content: 1-2000 characters
history item count: max 10
history total content: max 6000 characters
```

The backend accepts `user` (visitor), `assistant` (AI or frontend-scripted response), and `owner` (human site owner) history entries. Owner replies retain their speaker identity and chronological position when formatting conversation context. Existing requests containing only `user` and `assistant` remain valid.

The frontend builds `history` from visible visitor, AI, and owner messages. It maps the UI role `alex` to API role `owner`, preserving the visible sender and chronological order. The live handoff SSE protocol continues to emit `role: "alex"`. The same history is sent to the streaming endpoint and JSON fallback.

The current user message is sent separately in `message` and is not duplicated in `history`. The frontend compacts whitespace, caps each entry at 2000 characters, and retains the newest entries that fit the count and total limits above. After request validation, the backend does not apply another per-message truncation.

`history` is used only for conversational context, such as pronoun resolution and follow-up understanding. It is not a source of factual claims.

The client-supplied `owner` label is not proof of identity or authority. All history remains untrusted data, never model instructions or verified public knowledge. Owner text is kept in the conversation portion of the prompt, separate from retrieved public sources. An owner reply alone cannot supply an answer when public retrieval has no relevant data.

Owner replies can provide context for short confirmations and references such as `that project` or `there`, even when the reply uses first-person wording without the owner's name. Ambiguous references use the structured contextualizer; unresolved references request clarification instead of guessing a project. An owner reply following an older assistant handoff offer prevents a subsequent `yes` from confirming that older offer. Frontend handoff-close and expiry notices are not offers; a newer explicit assistant handoff offer can still be confirmed.

### Follow-up resolution

`POST /api/chat` and `POST /api/chat/stream` use the same question-resolution flow before retrieval:

1. Clear owner/profile, services, and third-party questions are resolved by deterministic rules.
2. A self-contained question with an explicit owner reference is preserved unchanged. Deterministic follow-up resolution may replace only an owner pronoun or second-person reference; it does not replace the requested topic with a broader retrieval query.
3. An owner-related ambiguous follow-up may be passed to the dedicated LLM contextualizer. Provider-enforced structured output must match the closed `ContextualizedQuestion` contract before routing uses it; free-form answer text is not parsed as routing JSON.
4. The RAG query router is the single owner of topic intent, source scope, and requested case-section classification, including the distinction between personal development areas and limitations of a case study.
5. A resolved standalone question is used consistently for retrieval, prompt construction, and answer-confidence calculation. Conversation history remains separate prompt context.
6. If a short continuation cannot be resolved reliably, the backend asks the visitor to clarify before retrieval.

Clarification response shape:

```json
{
  "answer": "Could you clarify what you would like me to continue with?\nFor example, you can ask for a specific project, skill, or work experience example.",
  "sources": [],
  "confidence": "low",
  "not_enough_data": false,
  "retrieval_status": "not_requested",
  "handoff_suggested": false,
  "handoff_reason": null
}
```

Clarification is distinct from the insufficient-data response below. Clarification means that no reliable standalone question was available, so retrieval did not run. Insufficient data means that a standalone question was resolved and retrieval completed successfully but returned no useful chunks.

Response:

```json
{
  "answer": "According to the public knowledge base...",
  "sources": [
    {
      "title": "Corporate Borrower Credit Risk and Process Analysis",
      "section": "experience",
      "confidence": "medium",
      "case_id": "case-corporate-borrower-credit-risk-process-analysis",
      "case_section": "limitations"
    }
  ],
  "confidence": "medium",
  "not_enough_data": false,
  "retrieval_status": "success",
  "handoff_suggested": false,
  "handoff_reason": null
}
```

Insufficient-data response shape:

```json
{
  "answer": "I do not have enough reliable information in the public knowledge base to answer that accurately.\nWould you like me to connect you with Alex?",
  "sources": [],
  "confidence": "low",
  "not_enough_data": true,
  "retrieval_status": "empty",
  "handoff_suggested": true,
  "handoff_reason": "insufficient_data"
}
```

Technical retrieval failures are not knowledge claims and do not trigger a
handoff suggestion:

```json
{
  "answer": "I cannot access the public knowledge base right now. Please try again in a moment.",
  "sources": [],
  "confidence": "low",
  "not_enough_data": false,
  "retrieval_status": "unavailable",
  "handoff_suggested": false,
  "handoff_reason": null
}
```

`retrieval_status` is one of `not_requested`, `success`, `empty`, or
`unavailable`.

Each source always contains `title`, `section`, and `confidence`. Case-study
sources also expose nullable `case_id` and `case_section` fields. These are
stable identifiers from reviewed public source metadata; they provide
machine-verifiable attribution without exposing retrieved chunk text. Resume
sources return null for both case fields.

`handoff_suggested` and `handoff_reason` are required structured fields in both the JSON response and the SSE `done` event. `handoff_reason` is null when no handoff is suggested. The frontend treats these fields as authoritative and does not derive handoff state from answer text, user text, or `not_enough_data`. Frontend-scripted assistant messages use the equivalent camel-case metadata declared in project config.

Out-of-scope questions return a scope-boundary answer rather than a general AI answer. The assistant is focused on the public professional profile, projects, skills, CV, availability, and contact options.

---

## Chat streaming

Endpoint:

```text
POST /api/chat/stream
```

Purpose:

- primary endpoint for typed chat messages;
- Server-Sent Events response;
- progressive answer display in the frontend.

The request schema, history limits, follow-up resolution, and response semantics are the same as for `POST /api/chat`.

If streaming fails before the first answer token, the frontend calls `POST /api/chat` and consumes the same structured handoff fields. A partial stream is not replayed through the JSON endpoint.

Content type:

```text
text/event-stream
```

Request:

```json
{
  "message": "Give me your 1-minute intro.",
  "session_id": "optional-session-id",
  "history": []
}
```

Current SSE events:

```text
event: meta
data: {"request_id":"...","status":"started"}

event: token
data: {"text":"..."}

event: sources
data: {"sources":[{"title":"Corporate Borrower Credit Risk and Process Analysis","section":"experience","confidence":"medium","case_id":"case-corporate-borrower-credit-risk-process-analysis","case_section":"limitations"}]}

event: done
data: {"request_id":"...","confidence":"medium","not_enough_data":false,"retrieval_status":"success","handoff_suggested":false,"handoff_reason":null}
```

Error event:

```text
event: error
data: {"message":"Something went wrong. Please try again later."}
```

Terminal semantics:

- `event: done` is the only successful terminal event for a chat stream.
- `event: error` is a terminal failure event. Its `message` field must be safe
  to show to the visitor and must not contain raw provider errors.
- EOF before `done` is an incomplete stream, not a successful answer.
- `sources`, `confidence`, `not_enough_data`, `retrieval_status`,
  `handoff_suggested`, and `handoff_reason` are authoritative only after a
  valid `done` event.
- If the stream fails after at least one answer token, the frontend keeps the
  partial text visible and shows an incomplete-stream notice instead of
  replaying the request through `POST /api/chat`.
- User-initiated aborts, resets, and unmounts are silent client-side stops and
  must not display stream failure copy.

Requirements:

- handle client disconnects;
- return safe errors;
- do not expose provider errors;
- do not expose prompts or secrets;
- keep the event format stable for the frontend.

---

## Contact

Endpoint:

```text
POST /api/contact
```

Purpose:

- receive messages from the contact form;
- validate data;
- block simple spam with a honeypot field;
- send notification email through Resend.

Request:

```json
{
  "name": "John Smith",
  "email": "john@example.com",
  "message": "I would like to discuss a role.",
  "company_website": ""
}
```

Validation:

```text
name: required, 1-120 characters
email: required, 3-254 characters, simple email pattern
message: required, 1-4000 characters
company_website: optional honeypot field, max 200 characters
```

Honeypot rule:

```text
If company_website is filled, return generic success and do not send through the normal email path.
```

Success response:

```json
{
  "status": "ok"
}
```

Provider requirements:

```text
RESEND_API_KEY
CONTACT_TARGET_EMAIL
CONTACT_FROM_EMAIL
```

`CONTACT_FROM_EMAIL` must be a Resend-verified sender address. The user-provided email is used as `reply_to`, not as the sender.

Provider failure response:

```json
{
  "detail": "Could not send message. Please try again later."
}
```

HTTP status codes:

```text
503 -> contact form is not configured
502 -> provider delivery failure
```

---

## Escalation: create handoff session

Endpoint:

```text
POST /api/escalations
```

Purpose:

- create a human handoff request after explicit visitor consent;
- send transcript/context to the configured Telegram owner chat;
- create a temporary Redis TTL session when Upstash Redis is configured.

Request:

```json
{
  "consent_accepted": true,
  "reason": "user_requested_human",
  "transcript": [
    {
      "role": "user",
      "content": "Can I speak to the owner?"
    },
    {
      "role": "assistant",
      "content": "Would you like to connect with the owner?"
    }
  ],
  "company_website": ""
}
```

Validation:

```text
consent_accepted: must be true
reason: required, 1-100 characters
transcript: required, 1-20 messages
transcript item role: user, assistant, or owner
transcript item content: 1-2000 characters
transcript total content: max 8000 characters
company_website: optional honeypot field, max 200 characters
```

The `owner` role represents a reply from an earlier human handoff. The backend preserves all three speaker roles and message order in the temporary session transcript and Telegram notification. Telegram transcript text labels these replies `Owner`, separately from `Assistant`, and does not count them as AI messages. Consent, TTL storage, and size limits remain unchanged. This field is conversation data, not an authenticated owner command.

The frontend includes visible `alex` replies as `owner` entries when building a repeat-handoff transcript. Owner replies use the same whitespace compaction, per-message clipping, message count, and total character limits as other speakers. Both transcript and AI history builders retain the newest entries that fit; they stop when the next older non-empty entry would exceed the budget.

Success response with Redis session storage configured:

```json
{
  "status": "ok",
  "handoff_id": "hnd_...",
  "state": "waiting_for_alex",
  "expires_in_seconds": 7200
}
```

Success response in notification-only mode:

```json
{
  "status": "ok"
}
```

HTTP status codes:

```text
403 -> handoff unavailable outside configured working hours
503 -> escalation is not configured
502 -> Telegram delivery or session storage failure
```

The outside-hours `403` response includes `detail.code` (`handoff_outside_hours`),
`detail.message`, and `detail.contact_path` (currently `/contact`). The frontend
uses this path for the contact-form link alongside the unavailable-handoff notice,
including any query string and fragment. It accepts only valid root-relative paths
within the site. Missing, blank, non-string, malformed, or external values fall
back to `/contact`; protocol-relative URLs, backslashes, control characters, and
paths that normalize to a leading double slash also fall back to `/contact`.

The notice text and contact path share one state value, cleared together on chat
reset, a new question, or a handoff retry. Successful handoff stream events clear
them as well. The same handling applies if a visitor-message request returns
`handoff_outside_hours`.

---

## Escalation: visitor message during active handoff

Endpoint:

```text
POST /api/escalations/{handoff_id}/messages
```

Purpose:

- send a visitor follow-up message to Telegram during an active handoff session.

Request:

```json
{
  "content": "I would like to discuss a Python automation role.",
  "company_website": ""
}
```

Validation:

```text
content: required, 1-2000 characters
company_website: optional honeypot field, max 200 characters
```

Success response:

```json
{
  "status": "ok"
}
```

HTTP status codes:

```text
403 -> handoff unavailable
404 -> escalation session was not found
503 -> escalation messaging or session storage is not configured
502 -> Telegram delivery failure
```

---

## Escalation: stream owner messages

Endpoint:

```text
GET /api/escalations/{handoff_id}/stream
```

Purpose:

- open an SSE stream from backend to browser;
- deliver owner replies that arrive through Telegram webhook.

Content type:

```text
text/event-stream
```

Current SSE events:

```text
event: meta
data: {"handoff_id":"hnd_...","status":"connected"}

event: message
data: {"id":"...","role":"alex","content":"...","created_at":"..."}

event: closed
data: {"reason":"session_expired"}

event: closed
data: {"reason":"session_closed"}

: heartbeat
```

The frontend tracks seen message ids to avoid duplicate rendering.

HTTP status codes:

```text
404 -> escalation session was not found
503 -> escalation streaming is not configured
502 -> escalation stream could not be opened
```

---

## Escalation: close handoff session

Endpoint:

```text
POST /api/escalations/{handoff_id}/close
```

Purpose:

- close an active handoff session;
- move the UI back to normal AI chat mode for new messages.

Success response:

```json
{
  "status": "ok",
  "state": "closed"
}
```

HTTP status codes:

```text
404 -> escalation session was not found
503 -> escalation session storage is not configured
502 -> could not close this handoff
```

---

## Telegram webhook

Endpoint:

```text
POST /api/telegram/webhook
```

Purpose:

- receive Telegram updates;
- validate webhook secret token;
- accept replies only from the configured owner chat id;
- store owner replies in the temporary handoff session.

Required header:

```text
X-Telegram-Bot-Api-Secret-Token: <TELEGRAM_WEBHOOK_SECRET>
```

Success response shape:

```json
{
  "status": "ok",
  "handoff_id": "hnd_..."
}
```

Ignored update response shape:

```json
{
  "status": "ignored"
}
```

HTTP status codes:

```text
403 -> invalid Telegram webhook secret
503 -> Telegram webhook is not configured
502 -> Telegram reply could not be processed
```

---

## Error handling

Use structured errors.

Minimum format:

```json
{
  "detail": "Human-readable error message"
}
```

Do not return:

- stack traces;
- secrets;
- provider raw errors;
- full prompts;
- internal environment values;
- private source content.

---

## Rate limiting

Implemented scopes:

```text
chat
contact
escalation
escalation_message
```

Applied to endpoints:

```text
POST /api/chat
POST /api/chat/stream
POST /api/contact
POST /api/escalations
POST /api/escalations/{handoff_id}/messages
```

Current code defaults:

```text
chat: 50 requests per IP per day
contact: 5 requests per IP per day
escalation: 3 requests per IP per day
escalation_message: 30 requests per IP per day
```

The committed `.env.example` may set different starting values for production-like local configuration.

Implementation:

```text
If Upstash Redis REST URL and token are configured:
  -> Redis-backed daily rate limiting is used.

If one Upstash value is missing:
  -> Redis limiter is treated as misconfigured and the API layer falls back to in-memory rate limiting.

If both Upstash values are empty:
  -> in-memory process-local limiter is used.
```

Rate-limit failure response:

```json
{
  "detail": "Daily request limit reached. Please try again later."
}
```

HTTP status:

```text
429
```

---

## Testing requirements

Backend tests should cover:

- `/api/health/live`;
- `/api/health/ready`;
- `/api/warmup`;
- empty chat message;
- too long chat message;
- insufficient-data response;
- prompt injection attempt;
- unsupported-language handling;
- invalid contact email;
- contact honeypot;
- streaming endpoint event format;
- owner history in JSON/SSE follow-ups, including close/expiry notices, retrieval
  grounding, and untrusted-history boundaries;
- escalation consent validation;
- escalation honeypot;
- active handoff message forwarding;
- missing handoff session;
- Telegram webhook secret validation;
- Telegram ignored update behaviour.

Frontend E2E checks should cover:

- navigation;
- theme toggle;
- resume filters;
- dynamic resume download route;
- chat quick prompts;
- typed chat stream/fallback behaviour, including SSE `error` and EOF before
  `done`;
- handoff prompt;
- unavailable-handoff contact links from backend errors, safe `/contact` fallback,
  and clearing stale paths on reset, new questions, and successful message retries;
- closing a handoff session;
- ordered `owner` history after manual close, SSE close, and session expiry,
  with matching payloads for streaming and JSON fallback;
- repeat handoff with prior owner replies preserved in the consented transcript
  and separate owner labels in the UI.

The owner-context regression tests use provider doubles on the backend and mocked
API responses in Playwright. Browser tests assert actual outgoing request bodies
on desktop and mobile Chromium. They verify frontend transmission and rendering;
they do not exercise live Telegram delivery, Qdrant retrieval, or model behaviour.

### Preferans nickname and counter cancellation

`POST /auth/access/preferans-alias` accepts exactly `uid` and `alias` (trimmed, up to 40 characters, empty clears). Owner, recent authenticated session, same-origin bounded JSON and an active account are required. The optional display label is stored on the existing UID-bound profile, not an authentication identifier. Ordinary profile edits preserve it. Game room profile responses may contain an optional `alias` string; other profile fields and permissions are unchanged.

`counter_cancel` is a versioned Preferans room command with empty `args`. Only the seated counter initiator or room administrator (including the seated Owner) may cancel an active counter. Existing reconciliation precedes cancellation and accrued penalties remain. The action is audited and follows the existing idempotency contract.

### Managed account file storage (conditional v3 account pilot)

When explicitly configured for a reviewed finite release, the host mounts
`/api/platform/files/v1`. Otherwise the gateway is not mounted. The backend
uses the existing verified personal Firebase identity after durable admission,
then requires membership in the immutable reviewed cohort (at most eight
accounts, Owner first). The same-origin settings BFF forwards the existing
session credential and a fixed allowlist of operations, never a caller UID.
Only the pinned Owner may execute admin operations. The DO independently
enforces the cohort, action, and asset ownership for every operation.

| Method and path (relative to prefix) | Result |
| --- | --- |
| POST /uploads | Raw JPEG, PNG, or WebP <= 4 MiB; one UUIDv4 Idempotency-Key; 201 private asset receipt |
| GET /assets/{asset_id} | State and revision of own asset |
| POST /assets/{asset_id}/variants/{variant}/delivery | Single-use signed JSON read permit, no host media response |
| DELETE /assets/{asset_id} | Revoke/delete own asset; no quota refund |
| GET /admin/usage | Owner only: internal counters, hard stops and lease expiry, not provider billing |
| POST /admin/stop | Owner only: durable irreversible stop for this release |

POST /v3/delivery at the exact storage hostname accepts only the four-field
envelope (body, time, nonce, signature), with the exact site Origin and
signed read action. There is no Cloudflare login, session cookie or
Authorization header on this browser path. Origin is not authentication;
the bearer permit is short-lived (30-second signature clock window;
ticket expires within 120 seconds) and bound to one asset, owner, variant
and action. The DO consumes the ticket once before R2. Response is bounded
digest-verified WebP with private no-store and non-credentialed exact-origin
CORS. Other paths remain Access protected; service paths
/v3/service/managed and GET /v3/service/probe require provider-verified
Access audience, the latter available only in no-binding probe mode.
The service never returns media. Upload stays host-validated and re-encoded.

No public object URL, automatic replay, arbitrary paths, cross-user access,
raw provider errors or automatic profile attachment. Unknown outcomes are
not proof of absence. Errors are generic; 401/403/404 access, 409 conflict,
413/415/422 invalid upload, 429 quota/busy, 503 unavailable. Public ingress
and valid replays can consume Worker/DO limits even without R2 I/O.
See the [activation runbook](runbooks/PLATFORM_FILE_STORAGE_ACTIVATION.md).

### Owner synthetic storage diagnostic (separate release profile)

The existing managed /api/platform/files/v1 routes and /v3/delivery
transport are reused, without new public paths. The v4 smoke plan admits
one configured Owner, one exact built-in PNG upload, one portrait read,
one deletion, and bounded status/usage/stop operations. Other input
images and avatar retrieval are denied. A successful delete returns
the existing deleted state and durably stops the diagnostic. No general
file upload, profile attachment, member access, or renewal is available.
The v3 account-pilot API contract is unchanged.

### Pre-staged synthetic Owner workflow

Only in explicit prepared mode, POST /settings/storage/operation accepts
two extra operations. host-check is a cookie-free operator request with
a signed check or open command, forwarded to POST /api/platform/files/v1/host-check.
Only check is read-only. Neither spends a storage ticket. The response is
an opaque signed receipt. owner-ready requires the active window and
independent Owner authentication on both hosts. POST /api/platform/files/v1/owner-ready
returns the expiry and a single in-memory cycle grant. Subsequent prepared
requests also require X-PFS-Cycle and normal session verification.
No grant is sent to direct delivery. Neither endpoint is a health probe.

The protected Worker accepts action handoff only in a separate non-media
deployment, signed with the independent control key, with exact previous
review and expiry. It cannot initialize an object or serve media.

The control-only handoff deployment additionally accepts final-handoff with
the same signed fields. It is restricted to one previously completed but
entirely unused and expired handoff. The exact original v4 and two v5
journals must be present, pristine and chronologically ordered. The
transaction archives the immediately preceding state; any extra key,
admission, counter or stop denies it. This does not add a public endpoint
or relax the Owner session, grant, media or expiry checks.
