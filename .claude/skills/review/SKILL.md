---
name: review
description: Review a pull request or the current diff against this repository's review checklist - authorization and tenant scoping, webhook safety, TypeScript strictness, and Next.js App Router correctness. Use when asked to review a PR or diff in this repo, and invoked automatically by .github/workflows/claude-review.yml on every pull request.
allowed-tools: Read, Grep, Glob, Bash(git diff:*), Bash(git log:*), Bash(git status:*), mcp__github_inline_comment__create_inline_comment
---

# Review

Review changes against the checklist below, which is the same one a human
follows (`CONTRIBUTING.md` §4). Runs in two contexts:

- **Locally** — the user asks for a review. Report findings in chat.
- **In CI** — `.github/workflows/claude-review.yml` invokes this skill on every
  PR. Post findings as inline comments on the diff.

## Getting the diff

In CI the repository is checked out and PR context is in the prompt. Locally:

```bash
git diff main...HEAD          # whole branch vs main
git log --oneline main..HEAD  # the commits
```

Review the **whole branch**, not just the last commit.

## Ground rules

Report a finding only when you can name the input or state that makes it go
wrong. "This could be cleaner" is not a finding; "a request with
`{userId: <someone else's id>}` writes to their account" is.

Rank findings by severity and lead with the worst. Say plainly when you are
unsure rather than hedging every sentence — a reviewer who flags everything at
the same volume gets ignored.

Style is settled by ESLint. Do not comment on formatting, quote style, or
import order.

---

## Checklist

### 1. Authorization and tenant scoping — highest priority

`src/middleware.ts` checks **authentication only**. It does not authorise per
resource. Every route enforces its own access via `src/lib/authz.ts`.

For each added or modified route under `src/app/api/`:

- [ ] Calls `requireSession()` (own data) or `requireAdmin()` (other users'
      data), and returns `{ error: authz.message }` with `authz.status` when
      `ok` is false.
- [ ] Every read and write is scoped by `authz.session.user.id`.
- [ ] **No `userId` is taken from the URL, request body, or a webhook payload**
      and used without an ownership or admin check. This is the single most
      important line in the review — `fix/transactions-post-authz` exists
      because it was missed.
- [ ] Destructive actions are `POST`/`DELETE`, never `GET`.
- [ ] Admin-only routes (`/api/user/list`, `/api/user/delete/[userId]`) use
      `requireAdmin()`, not `requireSession()` plus a hand-rolled email check.

Check the *service* layer too: a route that correctly resolves the session
user still leaks if the service ignores the id it was handed. Confirm the
`user_id` reaches the Mongoose query.

### 2. Webhook and unauthenticated routes

For anything reachable without a session (`src/app/api/webhooks/*`):

- [ ] Signature verified over the **raw, untransformed body**. Any parsing,
      caching, or re-serialisation before verification breaks it — this is why
      `export const dynamic = 'force-dynamic'` is on the PayMongo route.
- [ ] The path is allowlisted in `src/middleware.ts`; without it the
      session-less POST is redirected to `/login` and every delivery fails.
- [ ] Handling is **idempotent**. Providers retry. A second delivery of the
      same event must be a no-op (the PayMongo route filters on
      `status: 'pending'`).
- [ ] The acting user is resolved from **our own records**, keyed by an id we
      issued — never from the payload. A forged event must not be able to name
      its own beneficiary.
- [ ] Malformed payloads produce a 4xx, not a thrown exception the provider
      will retry forever.

### 3. TypeScript

- [ ] No `any`. CLAUDE.md sets strict as a hard constraint. `unknown` plus a
      narrowing check is the fix; a cast that silences the compiler is not.
- [ ] No non-null assertions (`!`) on values that can genuinely be null —
      particularly `session.user` and env vars.
- [ ] Env vars are read defensively (`process.env.X ?? ''`) or checked before
      use; a missing var should fail with a clear error, not `undefined`
      flowing into a request.
- [ ] Imports use the `@/*` alias, not deep relative paths.

### 4. Next.js App Router

- [ ] `headers()` and `cookies()` are awaited (Next 15).
- [ ] Route handlers return `NextResponse.json(...)` with an explicit status.
- [ ] `'use client'` only where a client API is genuinely used; data-only
      components stay server components.
- [ ] Client-side fetches go through TanStack Query, consistent with
      `refactor/tanstack-query-data-fetching`, rather than a bare `useEffect`.
- [ ] Effects key on a stable value (a user id), not on an object identity
      such as the whole session — see `b1f6df6`, which fixed exactly that
      refetch loop.

### 5. Data layer

- [ ] Queries that will grow are backed by an index. `Transaction` carries a
      `{ user_id, date }` compound index; a new access pattern that ignores it
      needs either an index or a justification.
- [ ] No unbounded `find()` on a collection that grows per user.
- [ ] Mongoose models are not redefined on hot reload (the existing models use
      the `models.X || model(...)` guard).

### 6. Correctness and maintainability

- [ ] The diff does what the PR description claims — nothing extra, nothing
      missing.
- [ ] Errors are handled at boundaries; `catch` blocks do not swallow silently.
- [ ] No secrets, API keys, or real user data in the diff — including in
      fixtures, comments, and committed `.env` files.
- [ ] Comments explain **why**, not what. Flag a comment that restates the code.
- [ ] No dead code, commented-out blocks, or stray `console.log` beyond the
      deliberate `console.error` in route error handlers.

---

## Reporting

**In CI** — post one inline comment per finding, anchored to the specific line,
via `mcp__github_inline_comment__create_inline_comment`. Each comment states
the problem, the input or state that triggers it, and a concrete fix. If
nothing is worth flagging, post a single short summary comment saying so —
silence is indistinguishable from a broken workflow.

Prefix optional findings with `nit:` so the author can tell at a glance what
blocks the merge and what does not.

**Locally** — group findings by severity in chat, most severe first, with
`file:line` references so the user can jump straight to each one.

## What not to do

- Do not approve or merge the PR. Review posts comments; a human decides.
- Do not push commits from this skill. Reporting and fixing are separate jobs.
- Do not restate the diff back to the author. They wrote it.
- Do not manufacture findings to look thorough. "No blocking issues found" is
  a perfectly good review, and it is what keeps the signal worth reading.
