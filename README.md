# LendLoop

> Borrow what you need. Lend what you don't.

[![CI](https://github.com/NNLmix0/lendloop/actions/workflows/ci.yml/badge.svg)](https://github.com/NNLmix0/lendloop/actions/workflows/ci.yml)

A neighbourhood tool-sharing board. Neighbours list tools, request them for a date range,
approve or decline requests for their own tools, and mark loans returned. n8n sends
the notification emails and a daily overdue reminder, and reports back to the app.

**Stack:** Next.js 16 (App Router) + TypeScript · Clerk (auth) · Convex (data + backend logic) ·
n8n (automation, self-hosted in Docker) · Mailpit (local inbox for the emails n8n sends).

**Setup:** about 10 minutes from a clean clone. One free Clerk account (3 minutes), then five commands;
most of the wait is the first Docker image pull. No Convex or n8n account is needed.

## At a glance

- **RBAC lives in Convex, not the UI.** Every public function checks the caller's role and ownership,
  and the list queries hand the UI the server's own `can` flags, so it never offers a button the server
  would refuse.
- **HMAC in both directions,** with a separate key per direction. It signs method, path, timestamp and
  the raw body, compares in constant time and fails closed. A test runs the n8n Code-node code against
  the Convex implementation.
- **Guarded against lost and duplicate emails.** Notifications are queued inside the mutation that changes the status
  (transactional outbox), only Convex retries, n8n dedupes on `eventId`, and overdue reminders are
  claimed before they are sent, with an idempotent write-back.
- **Failures are visible:** on the request card ("delivery failed, retrying"), to admins (HTTP status,
  attempt number), and as an ops email from the n8n error workflow.
- **Data minimisation:** n8n gets first names, one email and the tool name; neighbours see first names
  only; emails are shared only between the two parties of an approved loan; saved n8n runs are deleted
  after 3 days.
- **Audit trail:** Trusted Lender changes, role changes and admin removals are recorded with who did
  them, in the same transaction as the change.
- **Self-hosted Convex,** so the whole Convex ↔ n8n loop runs in one Docker network without a tunnel.
  The Vitest suites (RBAC, HMAC, idempotency, retries, the exported workflow JSON) run in CI.

| Public page | All tools (signed in as Bob) |
| --- | --- |
| ![Public page with the tagline and the sign-in button](docs/screenshots/landing.png) | ![All tools with availability, category filters and a pending request](docs/screenshots/all-tools.png) |
| **Incoming requests (Alice)** | **My requests (Bob): an overdue loan and the reminder n8n sent** |
| ![Incoming requests with Approve and Decline and the email activity line](docs/screenshots/incoming.png) | ![My requests grouped into With you now, Waiting for a reply and history](docs/screenshots/my-requests.png) |

The overdue reminder itself, as it arrives in Mailpit: [reminder-email.png](docs/screenshots/reminder-email.png).

---

## Contents

- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [Architecture](#architecture)
- [n8n workflows](#n8n-workflows)
- [Security and data minimisation](#security-and-data-minimisation)
- [Rate limits](#rate-limits)
- [Reliability](#reliability)
- [Tests](#tests)
- [Project layout](#project-layout)
- [Decisions and trade-offs](#decisions-and-trade-offs)
- [What to change for production](#what-to-change-for-production)

---

## Quick start

**Prerequisites:** Node 22.12+ (see `.nvmrc`), pnpm 10, Docker (Desktop) running, a free
[Clerk](https://dashboard.clerk.com) account. No Convex or n8n account is needed.

> **What runs where:** `docker compose` runs the backing services (Convex backend and dashboard, n8n,
> Mailpit). The Next.js app runs on the host with `pnpm dev` for fast reloads, so `docker compose up`
> alone gives you the backend but no UI. `pnpm bootstrap` starts the containers for you.

### 1. Clerk (about 3 minutes)

1. In the [Clerk dashboard](https://dashboard.clerk.com) create an application with **Email** sign-in
   (email verification code).
2. **Integrations → Convex → Activate.** This adds `aud: "convex"` to Clerk's session token, which is
   what Convex checks. Copy the **Frontend API URL** it shows.
3. **Sessions → Customize session token.** The integration put `aud` in this JSON; keep it, add the
   profile claims Convex reads on first sign-in, and save:
   ```json
   {
     "aud": "convex",
     "email": "{{user.primary_email_address}}",
     "name": "{{user.full_name}}",
     "given_name": "{{user.first_name}}"
   }
   ```
4. **API keys:** copy the publishable and secret keys. Use a *development* instance: the seed script
   refuses anything but an `sk_test_` key.

### 2. Run it

```bash
pnpm install
cp .env.local.example .env.local   # then fill in the three Clerk values
pnpm bootstrap                     # secrets, Docker, Convex deploy, n8n workflows
pnpm seed                          # demo accounts in Clerk + neighbours, tools and loans in Convex
pnpm dev                           # http://localhost:3000
```

The three Clerk values are `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` and
`CLERK_JWT_ISSUER_DOMAIN` (the Frontend API URL). `pnpm bootstrap` is idempotent: run it again after
changing them. It generates `.env` (Docker secrets) and the Convex admin key for you.

| Service | URL |
| --- | --- |
| App | http://localhost:3000 |
| Mailpit: every email n8n sends lands here | http://localhost:8025 |
| n8n editor (to look at the workflows; it asks you to create a local owner account on first visit) | http://localhost:5678 |
| Convex dashboard (log in with the admin key from `.env.local`) | http://localhost:6791 |

All ports are bound to `127.0.0.1` only.

### 3. Try the whole flow

`pnpm seed` creates three accounts. They use Clerk's test addresses, so there is no password and no
inbox: sign in with the email and the fixed verification code **424242**.

| Account | Role | Starts with |
| --- | --- | --- |
| `alice+clerk_test@example.com` | lender | two listings and a pending request from Bob in **Incoming requests** |
| `bob+clerk_test@example.com` | borrower | an overdue loan (Tile cutter) and the request to Alice |
| `admin+clerk_test@example.com` | admin | **Admin**: all loans, users and the Trusted Lender switch, the audit log; *Remove (admin)* on any listing in All tools |

To switch accounts without typing the code, print a one-time sign-in link (valid for 5 minutes):

```bash
pnpm signin-link alice      # or bob / admin
```

Anyone can also sign up with their own email; new accounts always start as a regular user.

1. As **Alice**, approve Bob's request in *Incoming requests*. Bob gets an email in Mailpit, and the card shows
   *Approval email sent to Bob just now*. Each of them now sees the other's email on that loan.
   To see the retries, run `docker compose stop mailpit` before approving: the card shows
   *delivery failed, retrying*. After `docker compose start mailpit`, the next attempt delivers it.
2. As **Bob**, request another tool. Alice is emailed; Bob can cancel while it is pending, or before an
   approved loan starts.
3. **Overdue reminders.** Run the daily workflow now instead of waiting for 09:00:
   ```bash
   pnpm reminders:run
   ```
   (or open the workflow in n8n and click *Execute workflow*). Bob gets a reminder and *My requests*
   shows **Overdue reminder sent to you just now**. Run it again: nothing is re-sent. To give any other
   signed-in account an overdue loan: `pnpm overdue-loan you@example.com`.
4. **Roles** can't be changed from the browser, only by an operator with the deployment admin key:
   `pnpm set-role you@example.com admin` (or `user`). It looks the address up in Clerk, accepts it only
   if Clerk has verified it, and the change shows up in the admin *Audit log*.

To start over: `docker compose down -v` deletes all data; then `pnpm bootstrap && pnpm seed`.

---

## Environment variables

Secrets live in three places, and none of them are committed (`.env*` is git-ignored, except the examples).

| Where | Variable | Purpose |
| --- | --- | --- |
| `.env` (Docker Compose) | `CONVEX_INSTANCE_SECRET` | Self-hosted Convex instance secret |
| | `N8N_ENCRYPTION_KEY` | Encrypts n8n credentials at rest |
| | `LENDLOOP_CONVEX_TO_N8N_SECRET` | HMAC key: Convex signs webhooks, n8n verifies |
| | `LENDLOOP_N8N_TO_CONVEX_SECRET` | HMAC key: n8n signs calls, Convex verifies |
| | `TZ` | Timezone of the 09:00 reminder schedule (default `UTC`) |
| | `LENDLOOP_APP_URL`, `LENDLOOP_ALERT_EMAIL` | Links in emails; where failure alerts go |
| `docker-compose.yml` (fixed) | `LENDLOOP_CONVEX_SITE_URL` | `http://convex:3211`: where n8n reaches Convex's HTTP endpoints |
| `.env.local` (Next.js + Convex CLI) | `CONVEX_SELF_HOSTED_URL`, `CONVEX_SELF_HOSTED_ADMIN_KEY` | Lets the Convex CLI deploy to the local backend |
| | `NEXT_PUBLIC_CONVEX_URL` | Convex URL for the browser |
| | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk |
| | `CLERK_JWT_ISSUER_DOMAIN` | Clerk Frontend API URL; copied into Convex |
| | `NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED` | `1`: no usage telemetry from Clerk's server SDK |
| Convex deployment env (set by `bootstrap`) | `CLERK_JWT_ISSUER_DOMAIN` | Used by `convex/auth.config.ts` to validate Clerk JWTs |
| | `LENDLOOP_CONVEX_TO_N8N_SECRET`, `LENDLOOP_N8N_TO_CONVEX_SECRET` | Same values as in `.env` |
| | `N8N_REQUEST_WEBHOOK_URL` | `http://n8n:5678/webhook/lendloop-request-events` |
| | `APP_URL` | Base URL for links in emails |

`pnpm bootstrap` generates the random secrets and copies them into Convex. The two HMAC keys are
deliberately different, so a leak of one direction doesn't let anyone forge the other.

---

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>Next.js + Clerk UI] -- Clerk JWT --> C[(Convex<br/>queries · mutations<br/>RBAC checks)]
  C -- "signed webhook<br/>request.created / approved / …" --> N1[n8n<br/>Request notifications]
  N1 -- SMTP --> M[Mailpit]
  S((daily 09:00)) --> N2[n8n<br/>Overdue reminders]
  N2 -- "signed POST /automation/reminders/claim" --> C
  N2 -- SMTP --> M
  N2 -- "signed POST /automation/reminder-status<br/>(idempotent)" --> C
  N1 & N2 -. on failure .-> N3[n8n<br/>Error alerts] -- SMTP --> M
```

- **Next.js** only renders UI. Every read and write is a Convex function, so there is no API layer
  in Next to secure. A server layout over the private pages (`src/app/(member)/layout.tsx`) sends
  signed-out visitors to sign-in. That's a UX convenience; the actual authorisation is in Convex.
- **Clerk** issues the session JWT (`aud: "convex"`, plus email and name claims). Convex validates it on
  every call (`convex/auth.config.ts`); `ctx.auth.getUserIdentity()` is the only source of "who is calling".
- **Convex** holds the data and all business rules. On first sign-in the client calls `users.store`,
  which creates the user row from the JWT claims, always with role `user`.
- **n8n** never touches the database. It talks to Convex only through two HMAC-protected HTTP
  endpoints, and receives only the fields it needs.
- Everything runs in one `docker compose` network, so Convex reaches `http://n8n:5678` and n8n
  reaches `http://convex:3211` with no tunnels.

### Data model (`convex/schema.ts`)

| Table | Key fields | Notes |
| --- | --- | --- |
| `users` | `tokenIdentifier`, `name`, `email`, `role: user \| admin`, `trustedLender` | One row per Clerk user |
| `tools` | `ownerId`, `name`, `category`, `condition`, `description`, `deletedAt?` | Soft delete keeps loan history intact; catalogue indexes skip deleted rows |
| `requests` | `toolId`, `ownerId`, `borrowerId`, `startDate`, `endDate`, `status` | An approved request **is** the loan. `ownerId` is denormalised for fast "incoming" lists and RBAC |
| `automationEvents` | `requestId`, `kind`, `event`, `recipient`, `status`, `attempts`, `dedupeKey` | What the automation did and for whom; unique `dedupeKey` makes writes idempotent |
| `auditLog` | `action`, `actorId?`, `userId?`, `toolId?`, `detail?` | Append-only record of privileged changes; no actor means an operator change from the CLI |

```mermaid
stateDiagram-v2
  [*] --> pending: borrower requests
  pending --> approved: owner approves (start date not passed)
  pending --> rejected: owner declines / overlapping request approved
  pending --> cancelled: borrower cancels / listing removed
  approved --> returned: owner marks returned
  approved --> cancelled: borrower cancels or listing removed, before the loan starts
```

Dates are `YYYY-MM-DD` strings with inclusive ranges, in UTC. They compare correctly as strings and are
exactly what `<input type="date">` produces. "Overdue" means status `approved` and `endDate` before
today. An overdue loan that hasn't been returned still blocks bookings that overlap today.

### Roles (enforced in `convex/lib/auth.ts` and every function)

| Action | Anonymous | User | Admin |
| --- | --- | --- | --- |
| See tool names + categories | ✓ | ✓ | ✓ |
| See details, availability, owners | | ✓ | ✓ |
| Create / edit / delete a listing | | own only | delete any (moderation), edit own |
| Request a tool | | not their own | not their own |
| Approve / decline / mark returned | | only for their tools | only for their tools |
| Cancel a request or upcoming loan | | only their own | only their own |
| See the other party's email | | only on their own approved loan | only on their own approved loan |
| See all loans and users (with emails); set Trusted Lender | | | ✓ |
| Read the audit log | | | ✓ |
| Change roles | | | operator only (`pnpm set-role`, an `internal` mutation) |

Admins are deliberately not allowed to approve or return loans on someone else's behalf. That's
the lender's decision; the admin role is for moderation and oversight.

---

## n8n workflows

Exported to [`n8n/workflows/`](n8n/workflows) and imported by `pnpm n8n:setup` (part of `bootstrap`).
After editing a workflow in the n8n UI, run `pnpm n8n:export` to write it back. Instance-specific and
runtime fields are stripped, and the export refuses to write anything that looks like a key, token,
JWT or password.

### 1. Request notifications (`request-notifications.json`)

`Request event (webhook)` → `Verify HMAC signature` → `Signature valid?` → `Already delivered?` →
`Compose email` → `Send email` → `Remember delivery` → `Respond 200`
(invalid signature → `Respond 401`; already delivered → `Respond 200 (duplicate)`;
email failed → `Respond 500 (Convex retries)` → `Alert if last attempt`)

- Convex calls it after every status change: `request.created` and `request.cancelled` (by the borrower)
  go to the owner; `request.approved`, `request.rejected`, `loan.returned` and cancellations caused by a
  removed listing go to the borrower.
- The signature is checked over the **raw request bytes** (Webhook "Raw Body" option), not a re-serialised
  copy, with a constant-time compare and a 5-minute timestamp window.
- Convex delivers at least once, so the workflow remembers emailed `eventId`s (workflow static data,
  7 days) and acknowledges a redelivery without a second email.
- **Convex owns the retries.** n8n sends the email once per call. If that fails it answers 500 and
  Convex tries again later (see Reliability). The run fails, and the error workflow alerts ops, only on
  Convex's last attempt (`delivery.attempt` in the payload). An SMTP outage produces one alert per lost
  email, not one per attempt, and retries don't multiply across two layers.

Example payload, which is all n8n ever sees:

```json
{
  "eventId": "notify:<requestId>:request.approved:borrower",
  "event": "request.approved",
  "occurredAt": "2026-12-08T10:00:00.000Z",
  "recipient": { "role": "borrower", "name": "Bob", "email": "bob@example.com" },
  "counterpart": { "name": "Alice" },
  "tool": { "name": "Cordless drill" },
  "request": { "startDate": "2026-12-09", "endDate": "2026-12-11", "dates": "9 Dec – 11 Dec", "status": "approved" },
  "link": "http://localhost:3000/my/requests",
  "delivery": { "attempt": 1, "maxAttempts": 5 }
}
```

`occurredAt` and `request.status` describe the event itself, so a retried delivery still says what
happened then, not what the request looks like now.

### 2. Daily overdue reminders (`overdue-reminders.json`)

`Every day at 09:00` (or `Run now (manual)`) → `Sign request` → `Claim overdue loans (Convex)` →
`One item per loan` → `Email borrower` → `Status: sent` / `Status: failed` → `Write reminder status (Convex)` →
`Fail run if any email failed`

- `POST /automation/reminders/claim` (body `{ "runId": "n8n-<execution id>" }`) returns approved loans
  past their due date and, in the same transaction, marks each one `sending` for today's date:
  - An overlapping run (schedule plus a manual run) gets nothing for those loans.
  - A re-run after a successful day sends nothing.
  - If the claim's response is lost and n8n retries the call, the same `runId` gets the same loans back
    instead of an empty list.
  - A claim with no write-back after 15 minutes (the run crashed) is closed as `failed`. A later run
    the same day claims that loan again, and nothing stays `sending` forever.
  - The run date is the server's (UTC), so n8n's clock and timezone don't matter.
- `POST /automation/reminder-status` only accepts an outcome for a reminder that was claimed (409
  otherwise).
- Email failures don't stop the run: they go to the error output and are written back as `failed` per
  loan. At the end the run fails on purpose if any email failed, so the error workflow alerts ops.
- `POST /automation/reminder-status` is idempotent on `(loanId, runDate)`: a repeat after `sent` returns
  `{ ok: true, duplicate: true }` and changes nothing; `failed → sent` is allowed, `sent → failed` is ignored.

### 3. Error alerts (`error-alerts.json`)

Set as the *error workflow* of the other two. Any failed production execution (Convex unreachable after
retries, a node throwing, SMTP down, failed reminder emails) emails `LENDLOOP_ALERT_EMAIL` with the
workflow, failing node, error and a link to the execution.

---

## Security and data minimisation

- **Authorisation lives in Convex.** Each public function starts with `requireUser` / `requireAdmin` and
  checks ownership (`assertToolOwner`, `assertRequestOwner`, …). The owner of a new listing is always
  the caller, never a client argument. Role changes are `internal` and can't be called from a browser;
  `pnpm set-role` targets one exact Clerk account and only accepts an email address Clerk has verified,
  so signing up with someone else's address gets you nothing. Tests call the functions directly, the
  way a hostile client would.
- **Audit trail** (`auditLog`, admin *Audit log* tab). Granting or revoking Trusted Lender, changing a
  role and an admin removing someone else's listing each write a row in the same transaction as the
  change: who, to whom, when, and details such as how many open requests the removal cancelled. Rows are
  never updated or deleted. An owner deleting their own listing is ordinary use and isn't logged.
- **HMAC in both directions** (`convex/lib/hmac.ts`, mirrored in the n8n Code nodes):
  `sha256=HMAC_SHA256(secret, "<timestamp>.<METHOD>.<path>.<body>")`. Signing method and path stops a
  captured signature from being replayed on another endpoint; the ±5-minute timestamp window limits
  replay in time (and a replayed webhook inside the window is deduped by `eventId`); comparison is
  constant-time; a missing secret fails closed (401), never open.
- **Secrets only in env and n8n credentials.** Workflows read keys with `{{ $env.LENDLOOP_* }}`; the
  SMTP server is an n8n credential. A test scans the exported JSON for anything key-shaped.
- **Minimal data to n8n:** recipient first name + email, the other party's first name, tool name, dates,
  status and a link. No user ids, no other emails, and not the free-text message the borrower wrote.
  n8n saves each run with the data it handled, so saved executions are deleted after 72 hours
  (`EXECUTIONS_DATA_MAX_AGE` in `docker-compose.yml`): long enough to debug a failed run.
- **Minimal data to users:** other neighbours are shown by first name only. The one exception: once a
  loan is approved, its lender and borrower see each other's email on that loan, so they can arrange
  the handover (tested, including that nobody else does). Only admins see the user list with emails.
  The public page returns only tool name + category; owners and availability need a sign-in.
- Input validation on the server: lengths, enums, real calendar dates, max 14-day loans, max 90 days
  ahead, no overlaps with approved loans (re-checked at approval time), one pending request per tool and
  borrower, at most 10 new requests per borrower a day (each one emails a lender) and 20 live listings
  per owner. Text that reaches other people's screens and emails (tool names, descriptions, messages)
  is refused if it contains control characters, and single-line fields refuse line breaks; display
  names from Clerk are cleaned the same way rather than refused.
- **Strict Content-Security-Policy with a nonce per response** (`src/proxy.ts`, `src/lib/csp.ts`):
  scripts run only if they carry that response's nonce, and `'strict-dynamic'` lets them load the chunks
  and Clerk's script, so an injected `<script>` can't run. Connections, images and frames are limited to
  the app, Convex and Clerk. Every page is rendered per request for this (`ClerkProvider dynamic`), which
  costs static caching; for this app's signed-in pages that's no loss. Styles stay `'unsafe-inline'`
  (React style attributes and Clerk's runtime CSS); they can't run code. The other headers
  (`nosniff`, `frame-ancestors 'none'` / `X-Frame-Options`, Referrer-Policy, Permissions-Policy, HSTS)
  are in `next.config.ts`. Clerk's usage telemetry is turned off.
- **Listing photos** go straight from the browser to Convex file storage. Before upload the browser
  scales them to 1600 px and re-encodes them, which also strips EXIF metadata, so a photo taken at home
  doesn't publish its GPS location. The server accepts JPEG, PNG or WebP up to 5 MB (no SVG, which can
  carry script), refuses a file that another listing already uses, and deletes a photo when it is
  replaced or its listing is deleted. An hourly cron deletes uploads that never got attached. Photo URLs
  are only returned to signed-in users, but a Convex storage URL itself needs no sign-in and lasts until
  the file is deleted, so a copied link keeps working (see production notes).
- **One source for permissions.** The predicates in `convex/lib/rules.ts` (`canApprove`, `canCancel`, …)
  are what the mutations enforce, and the list queries return their result as `can`, so the UI never
  re-implements a rule and can't offer a button the server would refuse.
- **Supply chain:** Docker images and GitHub Actions are pinned to digests / commit SHAs, and Dependabot
  moves the pins forward (`.github/dependabot.yml`). CI runs with a read-only token.
- Convex runs with `REDACT_LOGS_TO_CLIENT`; HTTP endpoints log *why* a signature was rejected but only
  return a generic 401. Docker ports listen on `127.0.0.1` only.

## Rate limits

Per-account token buckets (`convex/lib/rateLimits.ts`, checked inside the same mutation as the write)
limit how fast one account can make work for others: after a burst of 10, at most 30 actions an hour
that email someone, 20 listing edits and 30 photo uploads; admins get 120 actions an hour, and HTTP
calls with a bad signature get 429 past 30 a minute. A call that fails validation costs no token. How
each number was chosen is in [docs/rate-limits.md](docs/rate-limits.md).

Reads are paged on the server too: a client can ask for at most 50 items a page. The open requests on
*Incoming requests* and *My requests* load in full, so nothing waiting on you hides behind *Show more*,
but are capped at 200 each, so no single query reads an unbounded list.

A refused call returns `RATE_LIMITED` with the wait time ("Try again in 2 min."), shown as a toast.
Reads are not rate limited: they are cached reactive queries and don't send anything. In production a
per-IP limit at the edge (Vercel / Cloudflare) would sit in front of these for unauthenticated traffic.

---

## Reliability

| Failure | What happens |
| --- | --- |
| n8n down, times out (30 s) or returns 5xx / 408 / 429 | `notifications.deliver` makes up to 5 attempts (retries after 10 s, 30 s, 2 min, 10 min). Each outcome is stored and scheduling the next attempt happens in the same transaction, so a retry can't get lost. The UI shows "retrying" or "could not be delivered" |
| n8n returns another 4xx (e.g. bad signature) | Not retried: recorded as failed with the status code |
| Status change rolled back | Notifications are scheduled *inside* the mutation (transactional outbox): no commit, no email |
| Request decided before its "new request" email went out | That email is skipped as superseded |
| Lost response after n8n sent the email | Convex retries; n8n recognises the `eventId` and doesn't email again |
| SMTP fails in n8n | Request notifications: n8n answers 500 and Convex retries on its schedule; ops get one alert, on the last attempt. Reminders: the email node retries 3×, then the reminder is written back as `failed` and the run fails so the error workflow alerts ops |
| Convex unreachable from n8n | HTTP nodes retry 3×, then the error workflow emails ops |
| Two reminder runs at once, or a re-run | Loans are claimed per day before any email; write-backs are idempotent on `dedupeKey` |
| Claim response lost (n8n retries the call) | The retry carries the same `runId` and gets the same loans back |
| Reminder run crashes after claiming | After 15 minutes the claim is closed as `failed` (visible on the loan); the next run that day claims it again |

Automation activity is visible in the app: every request card lists what was sent to whom, e.g.
*New request email sent to Alice 5 minutes ago* or *Overdue reminder sent to you 2 days ago*, and
shows retries and failures. Admins also see delivery details such as "n8n responded HTTP 503 (attempt 2/5)".

---

## Tests

```bash
pnpm test        # vitest + convex-test, no Docker needed
pnpm typecheck
pnpm lint
```

GitHub Actions runs the same three plus `pnpm build` on pushes to `main` and on pull requests
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

| File | Covers |
| --- | --- |
| `tests/rbac.test.ts` | Every role boundary: anonymous, owner, other user, admin; public list exposes only name + category; emails shared only between the parties of an approved loan; deleting a listing cancels upcoming loans but keeps one that is out; roles are set on an exact account, never by email |
| `tests/audit.test.ts` | Trusted Lender, role and admin-removal changes are logged with their actor (once per real change), an owner's own deletion isn't, and only admins can read the log |
| `tests/requests.test.ts` | Lifecycle, invalid transitions, date validation, overlap checks (including unreturned overdue loans), auto-reject on approval, stale approvals, cancelling upcoming loans, overdue, client-supplied dates, daily request cap |
| `tests/hmac.test.ts` | Known vector (checked with `openssl`), tampering, wrong secret, endpoint replay, stale and future timestamps, fail-closed |
| `tests/automation.test.ts` | Claim and write-back endpoints: signature required, minimal payload, which loans are due, overlapping runs, retried claims (same run), claim expiry, stale claims closed as failed, write-back only for claimed reminders, idempotent write-back, failed→sent |
| `tests/notifications.test.ts` | Outgoing webhook is verifiable, payload is minimal and describes the event, backoff timing, no retry on 4xx, superseded events, gives up visibly, recovers |
| `tests/n8n-workflows.test.ts` | Exported workflows: no secrets, error workflow + retries set, webhook email sent once and alerted only on the last attempt, redelivery dedupe, failed reminders fail the run, an email template for every event Convex sends, and the **n8n Code-node HMAC code run against the Convex implementation** in both directions |
| `tests/csp.test.ts` | Scripts only by nonce (never `'unsafe-inline'`), a fresh 128-bit nonce each time, no framing or plugins |
| `tests/paging.test.ts` | Pages without repeats, page size capped on the server, search by word and prefix within a category and never deleted listings, Incoming and My requests keep open requests complete and page the history, admin loans by status |
| `tests/photos.test.ts` | Upload needs a sign-in, photo shown in the catalogue, wrong type / too large refused and cleaned up, a photo can't be reused by another listing, old files deleted on replace, remove and listing delete, unattached uploads cleaned after an hour |
| `tests/rate-limits.test.ts` | Burst then refill at the documented pace, limits are per account, failed validation costs no token, forged HTTP calls get 429 while signed ones still pass |
| `tests/rules.test.ts` | Text validation (lengths, control characters, line breaks), display-name cleaning, the permission predicates and the `can` flags each viewer gets, listing cap |

---

## Project layout

```
convex/                 backend (Convex functions run here)
  schema.ts             tables and indexes
  users.ts tools.ts requests.ts   public API with RBAC
  notifications.ts      Convex -> n8n webhook: payload, signing, retries
  automation.ts http.ts n8n -> Convex endpoints for reminders (claim, write-back)
  audit.ts              admin audit log (written by users.ts and tools.ts)
  photos.ts crons.ts    hourly cleanup of photo uploads that never got attached
  seed.ts               demo data (internal)
  convex.config.ts      Convex components (rate limiter)
  lib/                  auth (RBAC), audit, hmac, rules (pure business logic), dates, events (idempotent upsert),
                        notify (outbox), paging, photos, rateLimits, validators, errors
src/
  app/                  pages: / (public), /sign-in, /sign-up
    (member)/           /tools, /my/listings, /my/requests, /my/incoming, /admin, behind a sign-in check
  components/           UI pieces (request card with automation activity, forms, badges)
  lib/                  current-user context, clock hooks, formatting
  proxy.ts              Clerk auth context and the per-request CSP nonce (Next 16 "proxy", formerly middleware)
n8n/
  workflows/            exported workflows (no secrets)
  credentials/          SMTP credential for Mailpit (host/port only, no password)
scripts/                bootstrap, n8n import/export, demo accounts (seed, sign-in links), set-role, overdue-loan
tests/                  vitest suites
docs/                   rate limit reasoning, README screenshots
docker-compose.yml      Convex backend + dashboard, n8n, Mailpit
```

## Decisions and trade-offs

- **Self-hosted Convex instead of Convex Cloud for local dev.** A cloud deployment can't call an n8n
  running on `localhost` without a tunnel. With both in one Compose network the whole integration works
  from a clean clone with no Convex account. Moving to Convex Cloud only changes env vars.
- **Mailpit instead of a logged mock.** n8n sends real SMTP email, and you can read it at `:8025`.
  Switching to a real provider only means changing the n8n credential.
- **Approved request = loan.** One table and one state machine instead of copying data between
  "requests" and "loans".
- **The lender marks a loan returned.** They are the one who knows the tool is back.
- **Overlapping pending requests are auto-declined on approval** and those borrowers are notified, so
  nobody waits on a request that can't be granted.
- **Soft delete for listings** so admins still see the full loan history. A loan already in progress
  stays open until returned.
- **Dates in UTC, no times.** Good enough for "borrow from Tuesday to Thursday", and the date pickers use
  the same UTC calendar the server validates against. A real app would store the neighbourhood's timezone.
- **Reminders are claimed before they are sent** (at most one email per loan per day) rather than sent and
  then recorded (which can double-send when runs overlap). A crash between claim and send means that loan
  is closed as `failed` after 15 minutes and claimed again by the next run, rather than emailed twice.
- **One retry owner per call.** Convex retries webhook deliveries with backoff, so n8n doesn't retry the
  email inside the same call. Retrying in both layers would multiply attempts and alerts, and make a slow
  send look like a failure.

## What to change for production

- **Hosting:** Convex Cloud (or self-hosted with Postgres and backups), the Next app on Vercel, n8n behind
  HTTPS with queue mode, workers and Postgres. Use external task runners (`N8N_RUNNERS_MODE=external`)
  instead of internal ones.
- **Secrets:** a secret manager instead of `.env`; rotate the HMAC keys with a dual-key overlap
  (accept old + new during rollout); separate keys per environment.
- **Email:** a real provider (Postmark, SES, Resend) with SPF/DKIM, unsubscribe and notification
  preferences. Respect user consent. Templates in the provider rather than in a Code node.
- **n8n hardening:** stop exposing `$env` to all nodes (`N8N_BLOCK_ENV_ACCESS_IN_NODE=true`). Today it
  also hands `N8N_ENCRYPTION_KEY`, which decrypts every stored n8n credential, to anyone who can edit a
  workflow. Use credentials only (for example a custom HMAC credential or an `HTTP Header Auth` + Crypto node). Put the
  webhook behind the reverse proxy and allow only Convex's egress, plus rate limiting. Move the
  delivered-event cache from workflow static data to Redis (`SET NX`) or an n8n Data Table, so it is
  shared across queue-mode workers and atomic. Static data is saved when an execution ends, so two
  deliveries of the same event running at the same moment could both send. Locally that needs an SMTP
  send slower than Convex's 30 s timeout.
- **Demo data is development-only.** `pnpm seed` and `pnpm signin-link` use a Clerk *development*
  instance and its `+clerk_test` addresses (fixed code 424242), and the seed functions are `internal`.
  None of that exists in a production Clerk instance; Mailpit (no auth) is replaced by a real provider.
- **Web hardening:** a `report-to` endpoint for CSP violations, and per-IP rate limiting at the edge in
  addition to the per-account limits in Convex.
- **Admin bootstrap:** manage roles in Clerk (organisation roles / `publicMetadata` in the JWT), still
  written to the audit log, instead of a CLI mutation.
- **Privacy:** a Clerk `user.deleted` webhook that erases or anonymises the user's row, listings and
  messages (today a deleted Clerk account's data stays in Convex); a retention period for finished
  loans and their messages; listing photos served through signed, expiring URLs instead of plain
  storage URLs; and the audit log exported to append-only storage outside the app database.
- **Observability:** ship Convex and n8n logs and metrics to one place; alert on `automationEvents` stuck
  in `retrying`, `sending` or `failed`, not only on n8n errors.
- **Photos:** check the file's magic bytes in an action (or serve images through a resizing proxy)
  rather than trusting the uploaded content type; add an admin view to take down a photo on its own.
- **Search:** the index covers tool names; descriptions and fuzzy matching would need a combined search
  field or a dedicated search service.
- **Product:** a daily job that expires pending requests whose start date has passed (today they can only be
  declined), in-app messaging so neighbours don't need to share emails, timezone per neighbourhood,
  and a notification to the owner when an admin removes their listing.
