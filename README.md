# Spendwise

Upload a PDF bank statement, get your spending back as data you can search, categorise and chart.

Built for Philippine statements: Maya Black credit cards, the Maya wallet, GCash, BPI and UnionBank. GCash, BPI and UnionBank print a balance on every row, so each row is checked against it.

## What it does

- **Parses PDF statements** into individual transactions: date, merchant, amount, source
- **Tells sources apart** — credit card, bank account, e-wallet, cash — so you can see what was borrowed versus paid from money you had
- **Refuses duplicates**, so re-uploading a statement can't double your spending. A second real purchase, like another ₱50 coffee that day, can be added by hand or in the chat with **Add anyway**
- **Asks about card bills**: when a wallet or bank row matches a payment on your card statement, you choose whether to remove it, so the same money isn't counted twice
- **Charts it** — monthly totals, category breakdown, spend split by source
- **Answers questions about it** via an AI assistant that can also add expenses you describe in chat

## The one idea worth knowing

**Spendwise tracks money you spend. It has no concept of income.**

Every imported transaction is spending, stored as a positive number. A transaction's `type` says where the money came *from* — `credit_card`, `bank`, `wallet` or `cash` — never which direction it moved.

That means some rows are deliberately **not** imported, and the upload screen tells you which:

| Row | Why it's skipped |
|---|---|
| Card bill payment | Settles purchases already recorded — counting it charges the same pesos twice |
| Refund | Money coming back, which isn't modelled |
| Deposit or transfer received | Money received |

A transfer to another of your own accounts, or a cash withdrawal, may be counted twice if you record the other side too. On GCash, BPI and UnionBank statements the upload screen marks those rows, and you decide which to remove.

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

## How I build this

I build Spendwise with AI agents, and I decide what gets built and what ships. Most changes now go through a private Claude Code plugin that I call my software factory. It takes one job at a time from an idea to a pull request, and stops whenever the decision is mine.

Issue and plan → **I approve** → build → checks → reviews → **I try it** → pull request → **I merge**

| Who | Does what |
|---|---|
| **Me** | Choose the work and its order, approve or change each plan, try the result myself, send it back when it is wrong, merge |
| **AI agents** | Draft the plan, write the code and its tests, review the change |
| **Scripts** | Run lint, types and the build, repeat the browser checks kept from earlier jobs, and test the live site after a merge |

**Riskier changes get more review.** A small text fix is reviewed by the session that wrote it. Larger changes go to separate reviewers for the code and, if the change is visible, for how it looks and works. Login, payments and anything that deletes data also get a security review.

Some pull requests that show it working:

- [#66](https://github.com/riellll/credit-management/pull/66): the reviewers stopped it. A lost database connection was reported to the user as "you already have this transaction".
- [#65](https://github.com/riellll/credit-management/pull/65): I stopped it. The page said "please don't pay again" while the pay button still worked.
- [#63](https://github.com/riellll/credit-management/pull/63): deleting a user now also removes their transactions and AI usage, in an order that is safe to retry.

**To follow along,** see the [Roadmap](https://github.com/riellll/credit-management/issues/67). From here on, each job on it gets its own issue, which its pull request closes. Pull requests say what was tested and what was not. Weaknesses that somebody could misuse stay off the roadmap until they are fixed.

## Stack

Next.js 15 (App Router) · React 19 · TypeScript · MongoDB + Mongoose · Better Auth · Tailwind CSS v4 · shadcn/ui · Anthropic API · PayMongo

## Going further

- **[CLAUDE.md](CLAUDE.md)** — architecture, the spending model in detail, parser behaviour, and the conventions that are easy to get wrong (authorization, response caching, demo mode)
- **[CONTRIBUTING.md](CONTRIBUTING.md)** — branch naming, commit and PR standards

Two conventions are worth reading before touching an API route: `src/middleware.ts` authenticates but does **not** authorise per resource, and any route returning per-user data must set `Cache-Control: no-store`. Both have caused real bugs; both are explained in CLAUDE.md.
