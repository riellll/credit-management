# Contributing to Spendwise

This is the single source of truth for how work moves through this repository:
branches, commits, pull requests, and review. The `/commit`, `/pr`, and
`/review` Claude Code skills in [`.claude/skills/`](.claude/skills) implement
this document — if you change a rule here, change it in the matching skill too.

---

## 1. Branches

Always cut from an up-to-date `main`. Never commit to `main` directly.

```
<type>/<short-kebab-description>
```

| Prefix      | Use for                                                  |
| ----------- | -------------------------------------------------------- |
| `feature/`  | A new user-facing capability                              |
| `fix/`      | A bug fix                                                 |
| `refactor/` | A restructure that preserves behaviour                    |
| `chore/`    | Dependencies, config, tooling, docs, release plumbing     |

Real examples from this repo's history:

```
feature/paymongo-payments
feature/manual-transactions
fix/transactions-post-authz
refactor/tanstack-query-data-fetching
chore/pre-launch-hardening
```

The prefix carries the *type* of the change, which is why commit subjects
don't need a `feat:` / `fix:` prefix of their own (see §2.4).

---

## 2. Commits

### 2.1 Subject line

- **Imperative mood**: "Add", "Fix", "Refactor", "Update" — never "Added",
  "Adds", or "Adding". Read it as completing the sentence *"If applied, this
  commit will ___"*.
- **Capitalised**, with **no trailing period**.
- **72 characters or fewer.**
- Describes the *change*, not the files touched. `Fix cross-tenant write in
  POST /api/transactions` tells you what broke and where; `Update route.ts`
  tells you nothing.

### 2.2 Body

Required for anything beyond a one-line, self-evident change.

- Blank line after the subject.
- `- ` bullets, hard-wrapped at **72 columns**.
- Each bullet states **what changed and why it matters** — the constraint,
  risk, or invariant that motivated it. The diff already shows *what* the code
  does; the body is where the reasoning lives, because that is the part that
  cannot be recovered six months later.
- Close with a plain paragraph for anything an operator must act on: new
  environment variables, data migrations, required resets.

### 2.3 Worked example

This is commit `cd8c3f4`, abridged — the standard to aim for:

```
Add PayMongo one-time Pro upgrade with hosted checkout

- Add PayMongo REST client (src/lib/paymongo.ts) with Basic auth,
  Idempotency-Key support and HMAC-SHA256 webhook signature
  verification over the raw body, with a 300s replay window
- Add POST /api/webhooks/paymongo handling checkout_session.payment.paid;
  idempotent via a status:'pending' filter so redeliveries are no-ops
- Resolve the paying user from our own pending row keyed by checkout
  session id, never from the webhook payload, so a forged event cannot
  grant Pro to another account
- Allowlist /api/webhooks/* in middleware; without it PayMongo's
  session-less POST would be redirected to /login and every delivery
  would fail. The signature check is the authentication for that route

Requires PAYMONGO_SECRET_KEY and PAYMONGO_WEBHOOK_SECRET;
PAYMONGO_PRO_PRICE_CENTAVOS optionally overrides the default 49900.
```

Notice that bullets 3 and 4 are pure *why*. A reviewer reading only the diff
would have to reconstruct both, and might well "simplify" the middleware
allowlist away without them.

### 2.4 Why not Conventional Commits?

Conventional Commits (`feat:`, `fix:`, `BREAKING CHANGE:`) earns its keep when
a tool consumes the prefixes — automated semver bumps and generated
changelogs for a published package. Spendwise is a deployed application, not a
published package: there is no version to bump and no changelog to generate,
so the prefixes would be pure ceremony while fragmenting a history that is
already consistent across 25+ commits.

The type information is not lost — it lives in the branch prefix (§1) and in
the imperative verb that opens every subject.

If this ever ships as a versioned package, revisit this section first.

### 2.5 Trailers

Machine-readable trailers go last, after a blank line:

```
Co-Authored-By: Name <email>
```

---

## 3. Pull requests

### 3.1 Title

The PR title becomes the body of the merge commit, so it is permanent
history. Same rules as a commit subject: imperative, capitalised, no trailing
period, ≤72 characters.

### 3.2 Description

Fill in [`.github/pull_request_template.md`](.github/pull_request_template.md).
Two sections do the heavy lifting:

- **Why** — the problem being solved. If a reviewer has to open Linear or
  scroll Slack to understand why this exists, the description has failed.
- **Test plan** — what you actually ran. "Should work" is not a test plan;
  `npm run build` passing plus the manual steps you clicked through is.

The security checklist is not busywork. `src/middleware.ts` authenticates but
deliberately does **not** authorise (see [CLAUDE.md](CLAUDE.md)), so every API
route must enforce access itself. `fix/transactions-post-authz` exists because
that check was missed once already.

### 3.3 Size

Keep PRs reviewable. If the diff spans more than roughly 400 changed lines, or
mixes a refactor with a feature, split it. Dark mode shipped as five commits
across infrastructure → app shell → cards → tables → pages, and each was
independently reviewable.

### 3.4 Merge strategy

**Create a merge commit.** Do not squash. This repo's individual commits carry
real explanatory bodies (§2.2), and squashing discards them in favour of one
generated summary. The merge commit gives you the PR boundary; the commits
underneath give you the reasoning.

Delete the branch after merging.

---

## 4. Review

Every PR gets two passes.

### 4.1 Automated

| Workflow                                                             | Gate                                            |
| -------------------------------------------------------------------- | ----------------------------------------------- |
| [`ci.yml`](.github/workflows/ci.yml)                                  | `lint`, `typecheck`, `build` must all pass       |
| [`claude-review.yml`](.github/workflows/claude-review.yml)            | Claude reviews the diff and posts inline comments |

The Claude review runs the repo's own [`/review`](.claude/skills/review/SKILL.md)
skill, so the checklist it applies is the same one a human follows and lives
in version control next to the code it describes.

It needs an `ANTHROPIC_API_KEY` (or `CLAUDE_CODE_OAUTH_TOKEN`) repository
secret and the [Claude GitHub App](https://github.com/apps/claude) installed.
Without a secret the job fails deliberately rather than passing, because a
review job that reports success without reading any code is indistinguishable
from real coverage.

Treat its output as a **well-informed colleague, not an oracle**: verify each
finding against the code before acting. It is good at the mechanical checks
that are easy to miss under deadline — a missing `requireSession()`, a query
not scoped by `user_id`, an `any` that slipped past strict mode. It is weaker
on product intent and architectural judgement, which is why a human pass is
still required.

### 4.2 Human

The author is responsible for driving the PR to green, and for resolving or
replying to every review thread — a reply explaining why a suggestion doesn't
apply closes a thread just as well as a code change.

Reviewers should prioritise, in order:

1. **Authorisation and tenant scoping** — see §3.2 and the review skill.
2. **Correctness** — does it do what the description claims?
3. **Maintainability** — will the next person understand this?

Style is settled by ESLint, not by review comments.

---

## 5. Before you push

```bash
npm run lint       # ESLint
npm run typecheck  # tsc --noEmit, strict
npm run build      # catches what lint and tsc miss
```

All three run in CI anyway. Running them locally just means finding out in
thirty seconds instead of three minutes.

If `npm run typecheck` reports missing modules under `.next/types/`, the
`.next` directory is stale from a build on another branch — `tsconfig.json`
includes `.next/types/**/*.ts`, so the generated route validator still refers
to routes that branch does not have. `rm -rf .next` clears it. CI never hits
this, since every run starts from a fresh checkout.

`npm run build` needs a **reachable** `MONGODB_URI`. Collecting page data
imports every API route, and `src/app/api/auth/[...all]/route.ts` resolves
`toNextJsHandler(auth)` at module evaluation, which opens a Mongoose
connection. With no database the build fails there — so CI runs a `mongo:7`
service container, and locally you need your `.env.local` pointing at a
cluster you can actually reach.

There is no test runner configured in this project, which makes the build and
the manual test plan in the PR description your only real safety net — weight
them accordingly.
