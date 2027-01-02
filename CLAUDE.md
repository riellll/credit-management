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
FREE_GLOBAL_CHAT_DAILY_CAP= # Total AI messages ALL free accounts share per day (default 200; 0 turns free chat off; Pro is exempt)
DEMO_AI_PROVIDER=           # "gemini" answers demo chat with Gemini; anything else (default) uses Claude
GEMINI_API_KEY=             # Gemini API key, needed only when DEMO_AI_PROVIDER=gemini
GEMINI_MODEL=               # Optional override, default gemini-3.5-flash-lite
```

## Architecture

**Spendwise** is a Next.js 15 App Router application for parsing PDF bank statements and visualizing transactions. It uses React 19, TypeScript, MongoDB/Mongoose, Better Auth (Google OAuth only), and Tailwind CSS v4.

### Authentication Flow

Better Auth handles Google OAuth end-to-end. The session is stored in MongoDB's `session` collection.

[src/middleware.ts](src/middleware.ts) is an **optimistic, cookie-presence check only** — it runs on page routes (not `/api`, not static files), never validates the session, and never touches the database. No session cookie → redirect to `/login`. Everything else is enforced where the data is used:
- `isOnboarded` redirects live in the `(dashboard)` layout and the onboarding page, read off the validated session (`isOnboarded` is a Better Auth `additionalField`, typed on the client via `inferAdditionalFields`).
- The signed-in `/login` → `/` redirect lives in the login page, which validates the session server-side. Do **not** move it back to middleware: a present-but-invalid cookie (e.g. after rotating `BETTER_AUTH_SECRET`) is not cleared by Better Auth, so redirecting on cookie presence loops `/login` ↔ `/`.

Do not add DB calls back into middleware. It previously validated the session and queried `isOnboarded` on the Node runtime for nearly every request, which made each page view and API call a billed Vercel function invocation waiting on two MongoDB round-trips.

The auth server is configured in [src/lib/auth.ts](src/lib/auth.ts), and the client helper in [src/lib/auth-client.ts](src/lib/auth-client.ts). The route handler at `src/app/api/auth/[...all]/route.ts` proxies all OAuth callbacks.

**Only the sign-in addresses the app uses answer.** That route handler has one list of exact addresses for each method, and everything else under `/api/auth/` gets a 404 before the library is called. In production the library saves a row in `rateLimit` for every address it is asked for, even one that does not exist, so anyone could fill the database without an account. **A new feature of the library, or a second sign-in provider's `/callback/...`, needs its address on the list.** Never add one that ends in a free part. `scripts/checks/auth-addresses.mjs` covers this.

**The library stores some of what it is sent without a limit**, and `sign-in/social` does so without an account. So the same route handler refuses a `POST` body over 8 KB with a 413 before the library sees it, counting the bytes because the declared size can be missing. `update-user` is not on the list for the same reason: a page to edit a profile needs its own route with limits, like onboarding has. `scripts/checks/auth-request-limits.mjs` covers both.

### Authorization Convention (IMPORTANT)

The middleware only checks that a session cookie *exists*, and does not run on `/api` at all. It does **not** do per-resource authorization. Any API route that reads or mutates data must enforce access itself using the helpers in [src/lib/authz.ts](src/lib/authz.ts):

- `requireSession()` — for routes that act only on the caller's own data; scope all queries by `session.user.id`.
- `requireAdmin()` — for routes that touch other users' data (e.g. `/api/user/list`, `/api/user/delete/[userId]`). Admins are defined by the `ADMIN_EMAILS` env var.

Only `authz.ts` calls `auth.api.getSession()`. A page or other server code that just needs to know who is signed in uses `getSession()` from the same file, which returns the session or `null`. The library throws `UNAUTHORIZED` when a session is deleted while it is being renewed, and `getSession()` turns only that error into `null`. Every other error must pass through, or a database failure would look like being signed out. `scripts/checks/session-ends.mjs` covers both.

Both helpers return `{ ok: false, status, message }` on failure — return that as the HTTP response. **Never** trust a `userId` from the URL/body without an ownership or admin check, and never use `GET` for destructive actions.

### Deleting a User

`DELETE /api/user/delete/[userId]` (admin only) removes the user's sessions, transactions, card payments, AI/upload counters and login records, then the user. The user goes last so a failure part-way can be retried. **Payments for Pro are kept on purpose**: a PayMongo refund needs the row, and it is the only record of the sale. An id with no user must keep returning success, because that is how rows left behind by older deletions get cleared.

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
| `verify-upload-flow.mjs` | Regression suite for PDF imports — 28 checks against five real statements, listed in a gitignored `scripts/upload-cases.local.json` (shape: `upload-cases.example.json`) |
| `verify-csv-import.mjs` | Regression suite for CSV import and export — 48 checks, runs in a demo account, no session needed |
| `checks/bank-statements.mjs` | Uploads made-up GCash, BPI and UnionBank PDFs in demo accounts, no session needed. `checks/samples/bank-statements.mjs <folder>` writes the PDFs to look at |
| `checks/card-bill.mjs` | Imports made-up Maya card and wallet PDFs, and CSVs, and answers the question about a card bill counted twice. `checks/samples/maya-statements.mjs <folder>` writes the PDFs to look at |
| `migrate-to-spending-model.mjs` | One-off: `debit`→`wallet`, positive amounts, backfills `fingerprint` |
| `rebuild-fingerprints.mjs` | Repairs the duplicate protection of a database (`--db <name>`): wrong fingerprints and missing unique indexes. Deletes nothing, and lists statements that look imported twice. Run it on a database older than the index, and after changing `buildFingerprint()` |
| `fix-duplicate-accounts.mjs` | Removes leftover duplicate login records and adds the unique index that blocks new ones — run once per database (`--db <name>`) |
| `cleanup-auth.ts` | Wipes the auth collections so the Google onboarding flow can be retried |
| `fix-user-indexes.ts` | Drops the stray `id_1` index on the `user` collection |

Both migration scripts and `fix-duplicate-accounts.mjs` take `--apply`; without it they report what they would do and write nothing. `rebuild-fingerprints.mjs` uses `MONGODB_URI` from the environment when it is set, because the user in `.env.local` may not be allowed into another database.

`checks/duplicate-index.mjs` tests that repair on a throwaway database. It needs a server where it may make one: set `CHECK_MONGODB_URI`, for example to a MongoDB on this computer, or that part is skipped.

Google blocks sign-in from automation-controlled browsers, so **never try to drive the OAuth flow from Playwright** — seed a session with `seed-test-session.mjs` instead. PayMongo likewise can't reach `localhost`, so payments need `simulate-paymongo-webhook.mjs` to confirm.

Two skills cover these: **`run-app`** for opening or screenshotting the app in a browser, and **`test-billing`** for the PayMongo Pro flow.

Note: `next dev` silently moves to port 3001 when 3000 is taken. Check `netstat -ano | grep ":300"` before concluding a change had no effect.

Demo mode is the one flow that needs **no** seeded session — hitting `/demo` mints its own.

### Demo Mode (IMPORTANT)

Public, throwaway sandboxes so the app can be shown to people who have no account. Visiting `/demo` (or the button on `/login`) creates a private user seeded with ~106 sample transactions (spending only), grants Pro *features* for `DEMO_TTL_HOURS`, then deletes everything.

**Sessions are never hand-minted.** Sandboxes use Better Auth's `anonymous` plugin, not a hand-rolled cookie. The cookie name is `__Secure-` prefixed whenever `baseURL` starts with `https://` (see `createCookieGetter` in better-auth), so a hand-signed cookie works on localhost and silently stops matching in production. Let the plugin set it.

**Demo is a third `PlanId`, never a fake payment.** `getUserPlan` and `getBillingStatus` short-circuit on `isDemo` *before* querying `Payment`. Do not grant demo access by inserting a `status: 'paid'` row — that collection has a second reader, `claimDueRenewalReminders`, which would email a renewal notice to a throwaway address and count revenue nobody paid.

**The per-sandbox AI limit is not a spend cap.** Sandbox creation is public, so N sandboxes buy N × the per-user allowance. The actual bound is the shared counter in `consumeChatQuota` keyed `__demo_global__`, capped by `DEMO_GLOBAL_CHAT_DAILY_CAP`. Free accounts have the same problem — N Google accounts buy N allowances, all on the paid Claude API — so they share a second counter, `__free_global__`, capped by `FREE_GLOBAL_CHAT_DAILY_CAP` (default 200, sized to a ~$30/month Anthropic spend limit). **Pro is deliberately outside that pool**, so a paying customer never loses the assistant because someone farmed free accounts; the refusal message offers Pro for that reason. Keep the cap sized to the Anthropic Console spend limit: that limit is the hard backstop, this cap stops one bad day from spending the whole month's budget.

**A message that fails before any reply starts is given back, up to 10 a day per account.** `consumeChatQuota()` returns a `refund()` that releases exactly the counters it took, on the day they were counted. A new shared counter must be claimed through its `take()` so it is given back too. Never refund once a reply has started, because it was paid for, and keep the daily bound (`chat-refund-day:YYYY-MM-DD` in `ChatUsage`), or failing requests never reach a limit.

**Demo chat can run on Gemini; real accounts never do.** `chatProviderFor()` in [src/services/chat/index.ts](src/services/chat/index.ts) picks the model from the plan read out of the database — never from the request — so `/api/chat` answers demo sandboxes with Gemini when `DEMO_AI_PROVIDER=gemini` and everyone else with Claude. The Gemini key is meant to be free-tier, where Google may train on prompts, which is why real statements must never reach it and why the chat panel shows demo visitors a notice (it asks `GET /api/chat` which provider applies). When Gemini's project-wide free quota runs out, demo chat answers "busy" and **does not fall back to Claude** — a fallback would quietly put the demo back on the paid bill. Each provider lives in its own adapter (`claude.ts`, `gemini.ts`) and emits the same `text` / `proposal` events, so the panel doesn't know which model answered; the system prompt and `propose_transaction` schema are shared in `prompt.ts`.

**What one AI message carries is limited in bytes, not characters**, as some scripts cost several times more per character. The prompt lists at most 300 transactions, with 60 characters of each description, and 20,000 bytes with the totals. Only when they do not all fit does it take the newest by date, say how many are left out, and add totals per month and for the top 15 descriptions, worked out from **all** transactions. The earlier conversation has its own 20,000 bytes (`trimHistory()`). Anything new that goes into `buildSystemPrompt()` needs a limit too; `scripts/checks/chat-request-size.mjs` covers these.

**Sandbox fields live on the user document** (`isDemo`, `demoExpiresAt`, plus the plugin's `isAnonymous`), stamped by `databaseHooks.user.create.before` in [src/lib/auth.ts](src/lib/auth.ts). Note the `after` hook keys off `isAnonymous`, **not** `isDemo` — the field added by the before-hook does not survive into the after-hook's argument, and checking it there silently skips seeding and leaves every sandbox with an empty dashboard.

**Expiry does not end a session — the sweep is what ends a sandbox.** `demoExpiresAt` only marks a sandbox for deletion; the Better Auth session still has days left on it, and nothing checks the timestamp per request. So a sandbox stays fully usable between its TTL and the next `/api/cron/demo-cleanup` run. `getUserPlan` therefore keeps returning `'demo'` past expiry on purpose: downgrading to `'free'` there stripped the demo UI from an account that was still a sandbox, offered to "renew" a Pro pass the visitor never had, and enabled an upgrade button that only 403s.

The practical consequence is that the cron schedule, not `DEMO_TTL_HOURS`, sets how long anything a visitor uploaded actually persists — roughly TTL + the cron interval. Shorten the schedule in `vercel.json` to tighten it.

**A request can outlive its account.** The session is checked first and the account looked up later, so `getDemoState()` throws `AccountGoneError` when there is no such user, and every plan or limit lookup goes through it. Never answer "not a demo account" there: callers read that as a real account, with its limits, the paid AI and checkout. A route that looks up a plan or limit must turn the error into its 401; `scripts/checks/deleted-account.mjs` covers this.

### Database Models

There are two user-related model families:
- **Better Auth models** (`BetterAuthUser`, `BetterAuthAccount`, `BetterAuthSession`, `BetterAuthVerification`) — managed by the auth library, map to `user`, `account`, `session`, `verification` collections
- **Custom `User` model** — extends the `user` collection schema with onboarding fields (`isOnboarded`, `displayName`, `company`, `phone`, `acceptedTerms`)

When querying users outside the auth library, use `BetterAuthUser` (which wraps the same `user` collection) to access onboarding fields.

`Transaction` stores one document per row, linked to a user via `user_id` and grouped into a statement by a shared `statement_id`. There is no `Statement` or `Account` collection — a statement is denormalized onto its rows (`statement_id`, `statement_name`, `type`). GET `/api/transactions` regroups them in memory.

### Spending Model (IMPORTANT)

**Spendwise tracks money spent. It does not model income, deposits, or received money.** Every stored transaction is spending, so `amount` is always a **positive magnitude** and a sign carries no meaning. Do not reintroduce a signed convention.

`type` on a `Transaction` answers one question — *where the money was spent from*:

| Value | Source |
|-------|--------|
| `credit_card` | Borrowed on a card |
| `bank` | Deposit account (BPI, UnionBank), shown as "Bank account" |
| `wallet` | E-money balance (Maya Wallet, GCash) |
| `cash` | Physical cash |

It is **not** a direction flag. The previous model stored `credit_card \| debit \| cash` and derived debit/credit from a sign flip in `signedFlow()`; that read a card bill payment as *income*. Both the flip and the `debit` value are gone — `debit` names the instrument (a debit card reaches a wallet or bank balance), not the source. `bank` comes from uploads and CSV files only: Add Manually and the AI assistant offer Wallet and Cash.

**Bill payments and refunds are not imported.** `classifyRow()` in [src/services/pdf.service.ts](src/services/pdf.service.ts) drops them and returns them in `skipped` for the upload modal to show. Paying a card moves money between the user's own accounts: the purchase rows already recorded the spending, so importing the payment counts the same pesos twice — once at the swipe, again at settlement, usually in a different month. Any negative row on a card statement is treated the same way, whatever it calls itself.

**The other side of a card payment is asked about, never skipped.** A wallet or bank statement lists the same payment as an ordinary bill, so it is saved as spending. `findCardBills()` in [src/services/card-payment.service.ts](src/services/card-payment.service.ts) runs after every save through `POST /api/transactions` and looks for a wallet or bank row with the same amount, on the day of a card payment or up to 3 days before. `CardBillQuestion` then asks in the upload window. `scripts/checks/card-bill.mjs` covers this.
- **The app must not remove such a row by itself**: another bill can have the same amount, and without the card purchases that row is the only record of the spending.
- **Card payments are in their own collection, `cardpayments`**, at most 500 for one account, and only for this comparison. They are not transactions: never add them to a list, a total, the export or the AI prompt. Anything that deletes an account's transactions must delete these too.
- A comparison that fails gives `card_bills: null` and not an error, because the import is already saved. Only a deleted account answers 401.
- Answers are not stored, so importing either statement again asks again.

**Duplicate imports are blocked by `fingerprint`** — `sha256(date|amount|source|occurrence)` (see `buildFingerprint()` — the description is deliberately left out, so an edited description still matches), under a unique index on `{ user_id, fingerprint }`. Re-uploading a statement regenerates identical fingerprints and the rows are rejected; `insertMany({ ordered: false })` lets the non-duplicate rows through, and the count comes back as `duplicates`. The occurrence counter keeps genuinely repeated same-day charges distinct. **`fingerprint` is required and feeds a unique index**, so any row written outside `transaction.service.ts` must build one — legacy rows without it read as `null` and collide.

**"Add anyway" is the one way to add an equal row on purpose.** An equal row typed in Add Manually or confirmed in the assistant is refused like an imported one, and the answer says how many the user has (`existing`). The button sends that number back to `POST /api/transactions/manual`, for one row at a time, and `createManualCopy()` adds the row only if there are still no more than that. This is what makes a double click or a repeated request add one row, so never drop the number or try the next occurrence after a conflict. The row takes the **lowest free occurrence**, so that importing an export or the statement afterwards still matches every row. Uploads have no such button. `scripts/checks/add-anyway.mjs` covers this.

**That index can be missing without any error.** Mongoose builds it when the app starts, but MongoDB refuses while stored rows break it, and every import is then saved again. `GET /api/health` answers 503 when a unique index the app depends on is missing, and never says which one, as it is open to anyone; the server log does. The list is [src/lib/unique-indexes.mjs](src/lib/unique-indexes.mjs): add a new unique index there too. `rebuild-fingerprints.mjs --apply` builds what is missing.

Migrating existing data: `node scripts/migrate-to-spending-model.mjs --apply`, then `node scripts/rebuild-fingerprints.mjs --apply`.

### PDF Parsing

`POST /api/upload` accepts a multipart form upload, extracts text via `pdf-parse`, and runs regex patterns to identify transaction rows. It returns `{ transactions, statementType, skipped }` and saves nothing; `POST /api/transactions` persists.

**PDF uploads are limited per account per day** by `consumeUploadQuota()` in [src/services/usage.service.ts](src/services/usage.service.ts): 50 for Free and Pro, 10 for demo accounts, reset at midnight UTC. It runs before the body is read, and failed uploads count too, so a loop of broken files is not free. The count is a `ChatUsage` row with the period `upload-day:YYYY-MM-DD`, separate from the AI message counts. CSV import never reaches this route.

**An account can hold 20,000 transactions, a demo account 1,000.** `transactionLimitFor()` sits beside the PDF limit, and both save functions in [src/services/transaction.service.ts](src/services/transaction.service.ts) require its result, so any new way to add rows must pass it. A save that does not fit is refused whole with a 409; rows the account already has take no room. `insertWithinLimit()` counts before writing **and again after**, then deletes its own rows if parallel saves went over together. Do not drop the second count to save a query: without it, saves sent at the same time all pass the first.

**A demo account can end while a save is running, and rows without a user are never cleaned up**, because the cleanup finds them through the demo user. Three things together prevent that, so keep all three: `transactionLimitFor()` refuses a user that is gone instead of treating it as a real account, `insertWithinLimit()` checks after writing that the user still exists and otherwise takes its rows back (401), and `purgeDemoUser()` deletes the transactions once more after the user. Card payments follow the same rules. Nothing else may delete a demo user, which is why `disableDeleteAnonymousUser` is set in [src/lib/auth.ts](src/lib/auth.ts): the sign-in library's own route would leave the rows behind. `scripts/checks/transaction-limit.mjs` covers this and the limit.

**A PDF with more than 500 pages, 500,000 characters, or 1,000 on one line, or that takes over 10 seconds to read, is refused with a 422**, never cut short, as that would leave out spending without a word. `extractText()` counts while it reads, and opens the file with `openPdf()` in [layout.ts](src/services/statements/layout.ts): calling pdf-parse directly with a Buffer misreads small files. `openPdf()` also refuses a PDF with a page that cannot be read, naming the page: pdf-parse passes over such a page in silence, and never calls `pagerender` for one it cannot open, so the pages read are counted. `scripts/checks/pdf-limits.mjs` covers this.

`detectStatementType()` guesses the source from card-only keywords first, then wallet, then cash, defaulting to `wallet`. It is **only a guess**, so the upload modal shows a **Spent From** dropdown to correct it before saving. The older rule also matched "billing date" and "statement of account", which claimed `credit_card` for almost any PDF.

**The two Maya formats need two parsers.** `looksLikeWalletStatement()` dispatches to `parseWalletStatement()`; everything else goes through the block parser. Do not try to merge them — three things in the wallet layout break the card reader outright:

| Wallet layout | What it breaks |
|---|---|
| `-PHP 120.50` — sign *outside* the number | Generic matcher reads it as positive |
| A second amount per row (running balance) | Card parser takes the **last** amount, so every row became its balance |
| Detail on its own line below the row | Block buffering paired each row with the **previous** row's text |

Together these turned one wallet statement into more than double its real outgoing total, with both deposits imported as purchases.

In the wallet format the sign *is* the classification: negative is outgoing (spending), positive is money received and gets skipped with reason `incoming`. Both parsers reconcile exactly against the statement's own totals — the card against its Purchases line, the wallet against Total outgoing. **Use those totals as the regression check** when touching either parser; `scripts/verify-upload-flow.mjs` asserts them for the statements listed in your local `upload-cases.local.json`.

Statement furniture is skipped by `NOISE_LINE` before blocks are built. The section header (`Transactions`) and the billing-range line beneath it carry no amount, so without this they merge into the first transaction on **every page** — gluing `Transactions to` onto the merchant name and handing the row the range's start date. That filed a 25 Feb charge on 28 Jan.

**GCash, BPI and UnionBank have their own reader**, [src/services/statements/](src/services/statements/), which the upload route tries before `parseTransactions()`. It reads by position on the page: the nearest Debit or Credit heading gives the direction, and the previous balance plus or minus the amount must equal the balance printed on the row.
- It has no database, session or Next.js code, so other features can use it. `readBankStatement()` returns every row, money received too; `toUpload()` in `upload.ts` keeps the spending.
- **A bank is recognised by its layout, never its name.** UnionBank's name is not in its text, and GCash statements name other banks.
- A recognised file whose table cannot be read returns no rows. It must not fall back to `parseTransactions()`, which reads the running balance as the amount.
- **A row that does not add up is marked, not dropped or corrected**, and so is one that may be a move between the user's own accounts. "Bills Payment" is spending here: the card rule that skips it is not applied.
- **A row it cannot read makes the statement incomplete**, and the window says that one may be missing. Never skip such a line silently.
- It stops with a message at 5,000 rows or 500 pages, because file size alone does not limit the work.
- Real statements stay out of the repository. `scripts/checks/bank-statements.mjs` uses made-up PDFs with the same layout.

### CSV Import

The upload modal takes a CSV as well as a PDF. A CSV is read **in the browser** by [src/lib/csv-import.ts](src/lib/csv-import.ts) — no server extraction step — and lands in the same review table as a PDF, then saves through the same `POST /api/transactions`.

Files come from two places, so columns are detected rather than fixed: our template (`Date, Description, Amount`, downloadable from the upload guide) or a bank/e-wallet export. Detection matches header names first, looking past preamble lines above the header, then falls back to guessing from cell contents; anything still unknown opens a column picker. Money received is left out like it is for PDFs — via a mapped Money in / Credit column, or, in a single signed Amount column, whichever sign is in the minority (the review screen lets the user flip it). Slashed dates default to month-first unless a value over 12 settles it; when ambiguous the user can switch.

**Export and import share one format** — `Date, Description, Amount, Spent From, Statement` (`buildExportCsv()`), used by every Export button and the upload guide's "Export my data". The point is the round trip: export, add rows in a spreadsheet, import it back, and only the new rows are saved. That depends on two things:
- **Each row keeps its own Spent From.** A statement has a single `type`, so the modal saves one statement per source. Do not collapse a CSV to the dropdown's source: the source is part of `fingerprint`, and re-importing a mixed export under one source would miss every duplicate and count each card and cash row twice. The dropdown only fills rows whose Spent From is blank or unrecognised.
- **Import never updates.** Duplicates are matched on date, amount, source and occurrence — not description — so an edited description on an existing row is skipped as a duplicate, not saved as a change.

Descriptions that a spreadsheet would run as a formula (`=`, `+`, `-`, `@`) are exported with a leading `'` and stripped again on import.

**Every cell of the review table is editable, so `POST /api/transactions` treats rows as user input.** It rejects the whole request if any row lacks a valid `YYYY-MM-DD` date, a description, or an amount above zero, using `rowProblems()` from [src/lib/import-rows.ts](src/lib/import-rows.ts) — the same function the table uses to block Save. Previously the route trusted parser output and stored a missing date as *today* and a missing amount as ₱0. It also refuses a statement name that is not text or is over 200 characters, and `buildSystemPrompt()` lists only the 50 newest statements, with names cut to 80, so keep both limits when changing either; `scripts/checks/statement-names.mjs` covers them.

### Dashboard UI & Routing

All authenticated pages live under the `(dashboard)` route group:

| Route | Page |
|-------|------|
| `/` | Dashboard — MetricGrid, ActivityChart, PerformanceRow, TransactionTable |
| `/transactions` | Full transaction list with search, filter, pagination |
| `/analytics` | Spending ring chart, monthly bar chart, category breakdown |
| `/reports` | Per-statement accordion with CSV export |

[src/app/(dashboard)/layout.tsx](src/app/(dashboard)/layout.tsx) handles session loading, unauthenticated redirect, and renders `LeftSidebar` for all four pages.

`LeftSidebar` uses `usePathname()` + Next.js `<Link>` for URL-driven active states. The **Tools** section opens `UploadPDFModal` (Upload PDF / CSV — the dashboard header's Upload button opens the same modal) or triggers a client-side CSV export (Export Data). The **Latest Access** section is fetched live from `/api/transactions` and shows the 3 most recently uploaded statements.

**Below 1024px (`lg`) the same `LeftSidebar` slides in** over a dimmed page, opened from the top bar in the layout, which holds the open state. Everything except the menu is `inert` while it is open, so anything new added to the layout has to go inside one of those wrappers. The sidebar's two modals are rendered outside its `<aside>`, or they would be hidden along with it. Pages must fit 375px with no sideways scroll, and end with `pb-24` at every width so the floating chat button never covers the last row; `scripts/checks/mobile-menu.mjs` covers all of this.

The dashboard's trend badges come from `computeMonthlyTrends()` in [src/lib/transactions.ts](src/lib/transactions.ts), which compares the two most recent months **present in the transaction dates** rather than the wall-clock month — statements are usually uploaded well after the period they cover. With fewer than two distinct months it returns `null` and the card reads "Not enough history yet"; that empty state is deliberate, not a failure to load. These badges were hardcoded percentages until [#33](https://github.com/riellll/credit-management/pull/33).

Transaction data is fetched client-side from `/api/transactions` on each page that needs it, through `useTransactions()`. Its `data` is undefined while loading **and** after a failed load, so check `loading` and `loadFailed` before showing totals or an empty state; otherwise a failed load looks like a deleted account. Pages show `LoadErrorPanel` when `loadFailed`, and `RefreshErrorNotice` above the data already on screen when `refreshFailed`; `scripts/checks/load-errors.mjs` covers this.

### Path Aliases

`@/*` resolves to `./src/*` — use this consistently for imports.

### UI Components

Shadcn/ui ("new-york" style) is configured via [components.json](components.json). Add new components with `npx shadcn@latest add <component>`. Lucide React is used for icons.

Design tokens used throughout: `#36B76B` (green/primary), `#F4A13A` (amber), `#EF4444` (red), `#111827` (text), `#6B7280` (muted), `#9CA3AF` (placeholder), `#F9FAFB` (background), `#E5E7EB` (border).
