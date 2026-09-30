# Spendwise

Upload a PDF bank statement, get your spending back as data you can search, categorise and chart.

Built for Philippine statements — Maya Black credit cards and the Maya wallet — with a parser per format, because the two share almost nothing structurally.

## What it does

- **Parses PDF statements** into individual transactions: date, merchant, amount, source
- **Tells sources apart** — credit card, e-wallet, cash — so you can see what was borrowed versus paid from money you had
- **Refuses duplicates**, so re-uploading a statement can't double your spending
- **Charts it** — monthly totals, category breakdown, spend split by source
- **Answers questions about it** via an AI assistant that can also add expenses you describe in chat

## The one idea worth knowing

**Spendwise tracks money you spend. It has no concept of income.**

Every imported transaction is spending, stored as a positive number. A transaction's `type` says where the money came *from* — `credit_card`, `wallet` or `cash` — never which direction it moved.

That means some rows are deliberately **not** imported, and the upload screen tells you which:

| Row | Why it's skipped |
|---|---|
| Card bill payment | Settles purchases already recorded — counting it charges the same pesos twice |
| Refund | Money coming back, which isn't modelled |
| Wallet deposit | Money received |

## Getting started

```bash
npm install
# create .env.local — see below
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Sign-in is Google OAuth only.

### Required environment

At minimum you need `MONGODB_URI`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`. The AI assistant needs `ANTHROPIC_API_KEY`; billing needs the `PAYMONGO_*` set. Every variable is listed with its purpose in [CLAUDE.md](CLAUDE.md#environment-setup).

### Commands

```bash
npm run dev        # dev server (Turbopack)
npm run build      # production build
npm run lint       # ESLint
npm run typecheck  # tsc --noEmit
```

No test runner is configured. The safety net is `scripts/verify-upload-flow.mjs`, which drives real PDFs through the whole stack and asserts every total against the figure printed on the statement itself.

## Try it without an account

Visiting `/demo` creates a throwaway sandbox seeded with sample data, with Pro features enabled for a few hours, then deletes itself. Set `DEMO_MODE_ENABLED=true` to switch it on.

## Stack

Next.js 15 (App Router) · React 19 · TypeScript · MongoDB + Mongoose · Better Auth · Tailwind CSS v4 · shadcn/ui · Anthropic API · PayMongo

## Going further

- **[CLAUDE.md](CLAUDE.md)** — architecture, the spending model in detail, parser behaviour, and the conventions that are easy to get wrong (authorization, response caching, demo mode)
- **[CONTRIBUTING.md](CONTRIBUTING.md)** — branch naming, commit and PR standards

Two conventions are worth reading before touching an API route: `src/middleware.ts` authenticates but does **not** authorise per resource, and any route returning per-user data must set `Cache-Control: no-store`. Both have caused real bugs; both are explained in CLAUDE.md.
