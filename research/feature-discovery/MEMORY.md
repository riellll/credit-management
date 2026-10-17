# Feature Research Memory

Tracks what the daily Feature Discovery routine has already covered, so it
stops re-pitching the same idea without new evidence. Updated by the routine
itself after each run; not meant to be hand-edited.

- **Run count:** 1
- **Last run:** 2026-10-17
- **Next weekly review due:** after run 7 (2026-10-23, if the routine runs daily)

## Ideas by status

### Proposed (brief written, no decision yet)

| Idea | First proposed | Status |
|---|---|---|
| Credit card due-date & statement-summary tracking (extract due date / min due / total due from already-parsed PDF text) | 2026-10-17 | Explore further / prototype |

### Prototyped

_None yet._

### Backlog

_None yet._

### Building next

_None yet._

### Rejected

_None yet._

## Already implemented (do not re-propose)

- PDF statement import for both card and wallet (Maya) layouts, reconciled against the statement's own printed totals, with duplicate detection via `fingerprint`.
- AI chat assistant that proposes transactions from a text description or a receipt/statement photo, confirmed manually before saving (`/api/chat`, `propose_transaction` tool).
- Dashboard trend badges comparing the two most recent months actually present in transaction data (`computeMonthlyTrends`).
- Client-side spending-category breakdown in Analytics via keyword regex on merchant name (`categorise()` in `AnalyticsCharts.tsx`) — **not persisted**, recomputed on every load, not reused outside Analytics.
- Per-statement reports accordion with CSV export.
- Pro subscription renewal reminder emails at 14-day/3-day windows (`/api/cron/billing-reminders`, `claimDueRenewalReminders`, Resend) — this is a billing reminder, not a credit-card due-date reminder; do not confuse the two.
- Public demo sandboxes (Better Auth anonymous plugin, shared global AI-chat quota).

## Known constraints worth remembering before pitching an idea

- **No income/deposit tracking at all.** Spendwise is spend-only by design (see CLAUDE.md "Spending Model"). Any idea modeled on classic "safe-to-spend" (income − bills − spent) does not translate directly — there is no income figure to subtract from. Either the idea needs a self-declared allowance/budget instead of real income, or it doesn't fit.
- **No `Statement` or `Account` collection.** A statement is denormalized onto its `Transaction` rows (`statement_id`, `statement_name`, `type`). Any feature needing statement-level metadata (due date, credit limit, minimum due, running balance) currently has nowhere to live without either a new collection or denormalizing more fields onto `Transaction` rows, the same way `statement_name`/`type` already are.
- **PDF parser already sees statement-level text it throws away.** `detectStatementType()` in `pdf.service.ts` already matches on `credit limit`, `minimum amount due`, `total amount due` to *classify* the statement, but doesn't extract and keep those values. This is a cheap entry point for anything needing due dates, limits, or balances — no new import mechanism required.
- **`category` field on `Transaction` exists but is unused in practice.** Imported (PDF) transactions are never categorized at write time; the only categorization that exists is the client-side regex in Analytics, computed from the title and not persisted. Any budgeting-by-category feature needs to decide whether to finally populate and persist `category`, or keep deriving it ad hoc.
