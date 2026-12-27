<!--
  Title: imperative, capitalised, no trailing period, <= 72 chars.
  e.g. "Add PayMongo one-time Pro upgrade with hosted checkout"
  See CONTRIBUTING.md for the full standard.
-->

## Why

<!-- The problem this solves. A reviewer should not need Slack or Linear to
     understand why this branch exists. -->

## What changed

<!-- Grouped by area, at the altitude a reviewer needs to navigate the diff.
     Not a file-by-file restatement. -->

-
-

## Test plan

<!-- What you actually ran, not what should work. -->

- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] `npm run build`
- [ ] Manual steps:
      <!-- e.g. uploaded a statement PDF, confirmed rows appear on /transactions -->

## Review

<!-- Result of running /review in Claude Code on the whole branch: what it
     found, what was fixed, what could not be tested. Nothing on GitHub reviews
     the diff, so an empty section means the branch was not reviewed. -->

## Security checklist

<!-- src/middleware.ts authenticates but does NOT authorise per resource, so
     every route enforces access itself via src/lib/authz.ts.
     Tick only after checking the code. Strike through what does not apply. -->

- [ ] Every new/changed API route calls `requireSession()` or `requireAdmin()`
- [ ] All queries are scoped by `session.user.id`
- [ ] No `userId` is trusted from the URL, body, or webhook payload
- [ ] No destructive action is reachable via `GET`
- [ ] Any new unauthenticated route verifies a signature over the raw body and
      is allowlisted in `src/middleware.ts`
- [ ] No secrets, keys, or real user data in the diff

## Operator notes

<!-- New env vars, schema changes, required data resets — anything that makes
     the deploy more than a merge. Write "None" if there are none. -->

None

## Screenshots

<!-- UI changes only. Before / after, and dark mode if the surface supports it. -->
