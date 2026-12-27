---
name: review
description: Review a pull request or the current diff against this repository's review checklist - authorization and tenant scoping, webhook safety, TypeScript strictness, and Next.js App Router correctness. Use when asked to review a PR or diff in this repo, and always before opening a pull request (the pr skill calls it).
allowed-tools: Read, Grep, Glob, Bash(git diff:*), Bash(git log:*), Bash(git status:*)
---

# Review

Review changes against the checklist below, which is the same one a human
follows (`CONTRIBUTING.md` §4). It runs in Claude Code, not in GitHub Actions:
no workflow reviews a PR, so a branch nobody ran this on has not been reviewed.

## Getting the diff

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

## Run it, do not only read it

Reading misses what only shows up when the code runs. For anything the diff
changes that a user or an API caller can reach, exercise it, **including the
failure path**: the server erroring, the connection dropping, the wrong user
asking. The login page once passed lint, types, build and a read-through while
neither button showed an error offline.

- Use the `run-app` skill for pages and `test-billing` for payments.
- Test destructive routes on throwaway demo sandboxes, never on a real account,
  and remove whatever the test created.
- Say what you could not test. Google sign-in, for one, has to be done by hand.

## Get a second reader for risky changes

Whoever wrote the code is the wrong only reader of it. When the diff touches
authentication, authorization, payments, webhooks, or anything that deletes or
migrates data, also start a **fresh subagent** that has not seen the
conversation. Give it the branch name and this skill, not your own conclusions,
and tell it to review without editing. Verify each finding it returns before
reporting it.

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

Group findings by severity in chat, most severe first, with `file:line`
references so the user can jump straight to each one. Mark what blocks the merge
and what does not, then say what was tested and what was not.

## What not to do

- Do not approve or merge the PR. Review reports; a human decides.
- Do not push commits from this skill. Reporting and fixing are separate jobs.
- Do not restate the diff back to the author. They wrote it.
- Do not manufacture findings to look thorough. "No blocking issues found" is
  a perfectly good review, and it is what keeps the signal worth reading.
