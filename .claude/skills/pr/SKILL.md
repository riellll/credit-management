---
name: pr
description: Open a pull request against main that follows this repository's PR standard - imperative title, filled-in template with why/test plan/security checklist, and correct merge settings. Use when asked to "open a PR", "create a pull request", "ship this branch", or to improve an existing PR description.
---

# Pull request

Open a PR that matches [`CONTRIBUTING.md`](../../../CONTRIBUTING.md) §3. That
document is authoritative; this skill is the procedure.

**Only open a PR when you have been asked to.** Finishing a branch is not by
itself a request to open one.

## Procedure

### 1. Establish what is actually in the branch

```bash
git branch --show-current
git status --short
git log --oneline main..HEAD
git diff main...HEAD --stat
```

Read **every** commit in the range, not just the most recent one. The
description must cover the whole branch — a PR summarising only the last
commit is the most common way reviewers get blindsided.

### 2. Run the gates before you ask for review

```bash
npm run lint && npm run typecheck && npm run build
```

CI runs these anyway (`.github/workflows/ci.yml`). Finding a failure now costs
thirty seconds; finding it after review starts costs a cycle of someone else's
attention.

### 3. Review the branch

Run the `review` skill on the whole branch. This is the only code review the
PR gets: CI checks lint, types and the build, and nothing on GitHub reads the
diff.

- Fix every blocking finding, then repeat step 2.
- Record the result in the template's **Review** section, including what could
  not be tested.
- If the branch gains commits after the PR opens, review those too and update
  the section.

### 4. Push

```bash
git push -u origin <branch-name>
```

On network failure, retry up to four times with exponential backoff
(2s, 4s, 8s, 16s).

### 5. Write the title

The title becomes the body of the merge commit, so it is permanent history.
Same rules as a commit subject: imperative, capitalised, no trailing period,
≤72 characters.

```
Manual transactions, cash/debit payment types & analytics spend queries
Add PayMongo one-time Pro upgrade with hosted checkout
```

Not: `Updates`, `WIP paymongo`, `Fixes some bugs.`

### 6. Fill in the template

Use every section of [`.github/pull_request_template.md`](../../../.github/pull_request_template.md).
Populate it as a layout — do not copy its HTML comments into the body.

- **Why** — the problem, not the solution. A reviewer should not need Linear
  or Slack to understand why this branch exists.
- **What changed** — grouped by area, at the altitude of "what a reviewer
  needs to navigate the diff", not a file-by-file restatement.
- **Test plan** — what you *actually ran*. Name the commands and the manual
  steps you clicked through. "Should work" is not a test plan. With no test
  runner configured in this project, this section and the build are the only
  real safety net.
- **Review** — what step 3 found and what was fixed, or "No blocking issues".
- **Security checklist** — see step 7.
- **Operator notes** — new env vars, migrations, required data resets. Anything
  that makes the deploy more than a merge.

### 7. Work the security checklist honestly

`src/middleware.ts` checks *authentication* only — it does **not** authorise
per resource (CLAUDE.md, "Authorization Convention"). So for every route the
branch adds or touches, confirm:

- It calls `requireSession()` or `requireAdmin()` from `src/lib/authz.ts` and
  returns `{ status, message }` on failure.
- Every query is scoped by `session.user.id` — never by a `userId` taken from
  the URL, body, or a webhook payload.
- Destructive actions are not reachable by `GET`.
- Any new unauthenticated route (a webhook) verifies a signature over the raw
  body and is allowlisted in `src/middleware.ts`.

`fix/transactions-post-authz` exists because this was missed once. Tick these
boxes only after checking the code, not from memory of what you intended.

### 8. Create it

Use the GitHub MCP tools (`mcp__github__create_pull_request`); `gh` is not
available in this environment. Base is `main`.

### 9. Report back

Give the user the PR URL as a markdown link. Then offer to watch it:
`subscribe_pr_activity` delivers CI failures and review comments back into the
session so they can be handled as they land.

## Keeping the PR healthy

- **CI red** → fix and push. Never disable or skip a check to get green.
- **Merge conflict** → merge `main` into the branch and resolve. Do not
  force-push a branch someone else may have checked out.
- **Review comments** → address each one, or reply explaining why it does not
  apply. A reasoned reply resolves a thread just as well as a change.
- **Description drift** → if the branch grows during review, update the
  description. A stale description is worse than a thin one.

## Merging

**Create a merge commit** — do not squash. This repo's commits carry real
explanatory bodies and squashing discards them (CONTRIBUTING §3.4). Delete the
branch afterwards.

Merging is the author's call, not yours. Do not merge a PR unless explicitly
asked.
