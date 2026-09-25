# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev      # Start dev server with Turbopack (http://localhost:3000)
npm run build    # Production build with Turbopack
npm start        # Start production server
npm run lint     # Run ESLint
```

No test runner is configured in this project.

## Environment Setup

Copy `.env.local` and populate these required variables:

```
NEXT_PUBLIC_BASE_URL=http://localhost:3000
MONGODB_URI=                # MongoDB Atlas connection string
MONGODB_DB_NAME=            # Database name (defaults to 'credit-management'; prod uses 'spendwise-prod')
GOOGLE_CLIENT_ID=           # Google OAuth client ID
GOOGLE_CLIENT_SECRET=       # Google OAuth client secret
BETTER_AUTH_SECRET=         # Random secret for session signing
BETTER_AUTH_URL=http://localhost:3000
RESEND_API_KEY=             # Resend API key for emails
RESEND_FROM_EMAIL=          # Sender address for billing reminder emails (defaults to a placeholder)
ANTHROPIC_API_KEY=          # Claude API key for the AI assistant
ADMIN_EMAILS=               # Comma-separated allowlist for admin-only API routes
PAYMONGO_SECRET_KEY=        # PayMongo secret key (sk_test_... / sk_live_...)
PAYMONGO_WEBHOOK_SECRET=    # Verifies the Paymongo-Signature header on /api/webhooks/paymongo
PAYMONGO_PRO_PRICE_CENTAVOS=# Optional override for the Pro price, default 39900 (₱399.00)
CRON_SECRET=                # Shared secret Vercel Cron sends as `Authorization: Bearer` to /api/cron/*
DEMO_MODE_ENABLED=          # "true" enables public demo sandboxes; anything else disables them
DEMO_TTL_HOURS=             # How long a sandbox lives before cleanup can delete it (default 24)
DEMO_MAX_ACTIVE_USERS=      # Ceiling on concurrent sandboxes (default 200)
DEMO_GLOBAL_CHAT_DAILY_CAP= # Total AI messages ALL demo sandboxes share per day (default 300)
```

## Architecture

**Spendwise** is a Next.js 15 App Router application for parsing PDF bank statements and visualizing transactions. It uses React 19, TypeScript, MongoDB/Mongoose, Better Auth (Google OAuth only), and Tailwind CSS v4.

### Authentication Flow

Better Auth handles Google OAuth end-to-end. The session is stored in MongoDB's `session` collection. [src/middleware.ts](src/middleware.ts) intercepts all routes:
- Unauthenticated → redirect to `/login`
- Authenticated but `isOnboarded: false` → redirect to `/onboarding`
- Authenticated + onboarded → allow through

The auth server is configured in [src/lib/auth.ts](src/lib/auth.ts), and the client helper in [src/lib/auth-client.ts](src/lib/auth-client.ts). The route handler at `src/app/api/auth/[...all]/route.ts` proxies all OAuth callbacks.

### Authorization Convention (IMPORTANT)

The middleware only checks *authentication* (is there a session). It does **not** do per-resource authorization. Any API route that reads or mutates data must enforce access itself using the helpers in [src/lib/authz.ts](src/lib/authz.ts):

- `requireSession()` — for routes that act only on the caller's own data; scope all queries by `session.user.id`.
- `requireAdmin()` — for routes that touch other users' data (e.g. `/api/user/list`, `/api/user/delete/[userId]`). Admins are defined by the `ADMIN_EMAILS` env var.

Both return `{ ok: false, status, message }` on failure — return that as the HTTP response. **Never** trust a `userId` from the URL/body without an ownership or admin check, and never use `GET` for destructive actions.

### Response Caching Convention (IMPORTANT)

Any route returning **per-user** data must set `Cache-Control: no-store` explicitly:

```ts
return NextResponse.json(data, {
  headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
});
```

A 200 with no freshness directive may be cached heuristically by the browser, which then serves one user's data after state has changed — or, in the worst case, after a different user signs in. `/api/billing/status` and `/api/transactions` both had this bug. Client-side fetches of these routes should also pass `{ cache: 'no-store' }`; either layer alone can still serve a stale body.

The tell is that hitting the endpoint directly in the address bar shows correct data while the page disagrees. A navigation revalidates; a cached subresource fetch does not.

### Local Testing Scripts

`scripts/` holds local-only helpers (not part of the app, not used in production):

| Script | Purpose |
|--------|---------|
| `seed-test-session.mjs` | Mints a signed session cookie, skipping Google OAuth |
| `edge-google-session.mjs` | Opens Edge on that session |
| `simulate-paymongo-webhook.mjs` | Delivers the webhook PayMongo can't send to localhost |
| `smoke-test.mjs` | Walks every route, reports console/page/network errors |
| `verify-billing-refresh.mjs` | Regression test for the stale-plan cache bug |
| `verify-demo-mode.mjs` | Walks the whole demo sandbox flow — 18 checks, no session needed |
| `expire-demo-sandboxes.mjs` | Back-dates every sandbox so the cleanup cron has something to sweep |

Google blocks sign-in from automation-controlled browsers, so **never try to drive the OAuth flow from Playwright** — seed a session with `seed-test-session.mjs` instead. PayMongo likewise can't reach `localhost`, so payments need `simulate-paymongo-webhook.mjs` to confirm.

Two skills cover these: **`run-app`** for opening or screenshotting the app in a browser, and **`test-billing`** for the PayMongo Pro flow.

Note: `next dev` silently moves to port 3001 when 3000 is taken. Check `netstat -ano | grep ":300"` before concluding a change had no effect.

Demo mode is the one flow that needs **no** seeded session — hitting `/demo` mints its own.

### Demo Mode (IMPORTANT)

Public, throwaway sandboxes so the app can be shown to people who have no account. Visiting `/demo` (or the button on `/login`) creates a private user seeded with ~118 sample transactions, grants Pro *features* for `DEMO_TTL_HOURS`, then deletes everything.

**Sessions are never hand-minted.** Sandboxes use Better Auth's `anonymous` plugin, not a hand-rolled cookie. The cookie name is `__Secure-` prefixed whenever `baseURL` starts with `https://` (see `createCookieGetter` in better-auth), so a hand-signed cookie works on localhost and silently stops matching in production. Let the plugin set it.

**Demo is a third `PlanId`, never a fake payment.** `getUserPlan` and `getBillingStatus` short-circuit on `isDemo` *before* querying `Payment`. Do not grant demo access by inserting a `status: 'paid'` row — that collection has a second reader, `claimDueRenewalReminders`, which would email a renewal notice to a throwaway address and count revenue nobody paid.

**The per-sandbox AI limit is not a spend cap.** Sandbox creation is public, so N sandboxes buy N × the per-user allowance. The actual bound is the shared counter in `consumeChatQuota` keyed `__demo_global__`, capped by `DEMO_GLOBAL_CHAT_DAILY_CAP`.

**Sandbox fields live on the user document** (`isDemo`, `demoExpiresAt`, plus the plugin's `isAnonymous`), stamped by `databaseHooks.user.create.before` in [src/lib/auth.ts](src/lib/auth.ts). Note the `after` hook keys off `isAnonymous`, **not** `isDemo` — the field added by the before-hook does not survive into the after-hook's argument, and checking it there silently skips seeding and leaves every sandbox with an empty dashboard.

**Expiry does not end a session — the sweep is what ends a sandbox.** `demoExpiresAt` only marks a sandbox for deletion; the Better Auth session still has days left on it, and nothing checks the timestamp per request. So a sandbox stays fully usable between its TTL and the next `/api/cron/demo-cleanup` run. `getUserPlan` therefore keeps returning `'demo'` past expiry on purpose: downgrading to `'free'` there stripped the demo UI from an account that was still a sandbox, offered to "renew" a Pro pass the visitor never had, and enabled an upgrade button that only 403s.

The practical consequence is that the cron schedule, not `DEMO_TTL_HOURS`, sets how long anything a visitor uploaded actually persists — roughly TTL + the cron interval. Shorten the schedule in `vercel.json` to tighten it.

### Database Models

There are two user-related model families:
- **Better Auth models** (`BetterAuthUser`, `BetterAuthAccount`, `BetterAuthSession`, `BetterAuthVerification`) — managed by the auth library, map to `user`, `account`, `session`, `verification` collections
- **Custom `User` model** — extends the `user` collection schema with onboarding fields (`isOnboarded`, `displayName`, `company`, `phone`, `acceptedTerms`)

When querying users outside the auth library, use `BetterAuthUser` (which wraps the same `user` collection) to access onboarding fields.

`Transaction` stores parsed statements as stringified JSON linked to a user via `user_id`. Parsed back in GET `/api/transactions`.

### PDF Parsing

`POST /api/pdf_extraction` accepts a multipart form upload, extracts text via `pdf-parse`, and runs regex patterns to identify transaction rows (date, amount, description). Results are returned as JSON and saved via `POST /api/transactions`.

### Dashboard UI & Routing

All authenticated pages live under the `(dashboard)` route group:

| Route | Page |
|-------|------|
| `/` | Dashboard — MetricGrid, ActivityChart, PerformanceRow, TransactionTable |
| `/transactions` | Full transaction list with search, filter, pagination |
| `/analytics` | Spending ring chart, monthly bar chart, category breakdown |
| `/reports` | Per-statement accordion with CSV export |

[src/app/(dashboard)/layout.tsx](src/app/(dashboard)/layout.tsx) handles session loading, unauthenticated redirect, and renders `LeftSidebar` for all four pages.

`LeftSidebar` uses `usePathname()` + Next.js `<Link>` for URL-driven active states. The **Tools** section opens `UploadPDFModal` (Upload PDF) or triggers a client-side CSV export (Export Data). The **Latest Access** section is fetched live from `/api/transactions` and shows the 3 most recently uploaded statements.

Transaction data is fetched client-side from `/api/transactions` on each page that needs it.

### Path Aliases

`@/*` resolves to `./src/*` — use this consistently for imports.

### UI Components

Shadcn/ui ("new-york" style) is configured via [components.json](components.json). Add new components with `npx shadcn@latest add <component>`. Lucide React is used for icons.

Design tokens used throughout: `#36B76B` (green/primary), `#F4A13A` (amber), `#EF4444` (red), `#111827` (text), `#6B7280` (muted), `#9CA3AF` (placeholder), `#F9FAFB` (background), `#E5E7EB` (border).

---

## Refactor Plan — Week 1 (Critical)

Goal: Refactor backend foundation for scalability, maintainability, and data integrity.

### Task 1 — Transaction Schema Refactor (Highest Priority)

**Problem:** Transactions stored as stringified JSON — prevents efficient querying and scaling.

**New `Transaction` schema** (`src/models/Transaction.ts`):
- `user_id`: ObjectId (required, indexed)
- `date`: Date (required)
- `amount`: number (required)
- `description`: string (required)
- `category`: string (optional)
- `statement_id`: ObjectId (optional) — groups transactions from the same upload
- `statement_name`: string (optional)
- `createdAt`: Date (auto)

**Indexes:** `{ user_id, date }` compound, `{ category }` optional.

**API changes:**
- `POST /api/transactions` → `insertMany` individual documents
- `GET /api/transactions` → returns grouped-by-statement shape (frontend compatible)

Backward compatibility NOT required — data reset is acceptable.

---

### Task 2 — Service Layer

**New folder:** `src/services/`

| File | Responsibilities |
|------|-----------------|
| `transaction.service.ts` | `createTransactions(data)`, `getTransactionsByUser(userId)` |
| `pdf.service.ts` | `extractText(file)`, `parseTransactions(text)` |

Route handlers are thin controllers: parse request → call service → return response.

---

### Task 3 — API Cleanup

| Old route | New route |
|-----------|-----------|
| `POST /api/pdf_extraction` | `POST /api/upload` |
| `POST /api/transactions` | unchanged |
| `GET /api/transactions` | unchanged |

- `/api/upload` → calls `pdf.service` → returns parsed data
- `/api/transactions POST` → calls `transaction.service` → saves data
- `/api/transactions GET` → returns user transactions grouped by statement

**Constraints:** TypeScript strict (no `any`), async/await, no new frameworks.
