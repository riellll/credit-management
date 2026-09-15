---
name: commit
description: Write and create a git commit that follows this repository's commit standard - imperative subject, wrapped bullet body explaining why, and operator notes for new env vars or migrations. Use whenever staging or committing work in this repo, or when asked to "commit this", "save this work", or to fix a commit message.
---

# Commit

Produce a commit that matches [`CONTRIBUTING.md`](../../../CONTRIBUTING.md) §2.
That document is authoritative; this skill is the procedure for applying it.

## Procedure

### 1. See what you actually have

```bash
git status --short
git diff            # unstaged
git diff --staged   # staged
git log --oneline -5
```

Never write the message before reading the diff. The body has to explain *why*
each change exists, and that can only come from the change itself.

### 2. Check you are on the right branch

```bash
git branch --show-current
```

If it is `main`, stop and cut a branch first — `<type>/<kebab-description>`
using `feature/`, `fix/`, `refactor/`, or `chore/` (CONTRIBUTING §1). Never
commit to `main`.

### 3. Stage deliberately

Stage files by name. Avoid `git add -A` and `git add .`, which sweep up
`.env*` files, scratch output, and editor droppings.

```bash
git add src/app/api/transactions/route.ts src/services/transaction.service.ts
git status   # confirm exactly what is staged
```

If the staged set covers two unrelated concerns, make two commits. A commit
should have one reason to exist.

### 4. Decide whether the change splits

Large features land as a sequence of commits, each independently reviewable —
dark mode shipped as infrastructure → app shell → cards → tables → pages. If
you can describe the work as "X, and also Y", it is two commits.

### 5. Write the message

**Subject** — imperative, capitalised, no trailing period, ≤72 chars,
describing the change rather than the files:

```
Fix cross-tenant write in POST /api/transactions
Add manual transaction entry feature
Refactor dashboard data fetching to TanStack Query
```

Not: `Updated route.ts`, `bug fixes`, `Adds validation.`

**Body** — blank line, then `- ` bullets hard-wrapped at 72 columns. Each
bullet gives the change *and the reason it matters*: the constraint, risk, or
invariant behind it.

Ask of every bullet: *would a reviewer reading only the diff be able to
reconstruct this sentence?* If yes, it is noise — the diff already says it. If
no, it is exactly what belongs there.

High-value reasons to capture in this codebase:

- Why a route is or is not session-scoped (`src/lib/authz.ts`)
- Why a webhook is allowlisted in `src/middleware.ts`
- Why a payload field is read from our own records rather than the request
- Why a body must not be cached or transformed before signature verification

**Operator note** — if the change needs action to deploy, close with a plain
paragraph naming it:

```
Requires PAYMONGO_SECRET_KEY and PAYMONGO_WEBHOOK_SECRET;
PAYMONGO_PRO_PRICE_CENTAVOS optionally overrides the default 49900.
```

Cover new or renamed env vars, schema changes, and required data resets. The
`Transaction` refactor in CLAUDE.md explicitly accepts a data reset — that
kind of thing must be stated, not discovered in production.

Do **not** use Conventional Commits prefixes (`feat:`, `fix:`). CONTRIBUTING
§2.4 explains why: the type already lives in the branch prefix, and this
repo's history is consistent without them.

### 6. Commit

Always pass the message as a heredoc so wrapping survives:

```bash
git commit -m "$(cat <<'EOF'
Add cash/debit payment types and analytics spend queries

- Add `statement_type` to the Transaction model so cash and debit rows
  can be aggregated separately without a second collection
- Scope every analytics aggregation by session user id; the previous
  pipeline matched on `user_id` supplied by the client
EOF
)"
```

Append any trailers (such as `Co-Authored-By:`) after a blank line at the end.

### 7. Verify

```bash
git log -1 --format='%B'
```

Read it back as a stranger would. If the subject does not complete *"If
applied, this commit will ___"*, rewrite it.

## Amending

Only amend a commit that has **not** been pushed. Rewriting pushed history
breaks everyone else's checkout — on a shared branch, add a new commit
instead.

## Pre-flight

Before the commit that ends a piece of work:

```bash
npm run lint && npm run typecheck && npm run build
```
