---
name: run-app
description: Launch, open, drive, or verify this app in a real browser — screenshot a page, confirm a UI change renders, check a route for console or network errors, or reproduce something a user reported. Covers choosing between headless self-verification and handing a real browser to the user, and how to get an authenticated session, which is not obvious here because Google blocks automated sign-in. Use before attempting any Playwright or browser automation against this project.
---

# Running this app in a browser

## Choosing how to verify

Decide this before writing any browser code. The two modes fail in different
directions, and picking wrong wastes either your time or theirs.

**Verify it yourself, headless** — the default. Right for anything with an
objective answer: does the route render, are there console or network errors,
does the API return the expected shape, does a fix actually hold. It is fast,
repeatable, costs the user nothing, and leaves a script behind that can be run
again later.

```bash
node scripts/smoke-test.mjs                 # all routes
node scripts/smoke-test.mjs --shots <dir>   # screenshots to look at
```

**Hand it to the user** when headless genuinely cannot answer the question:

- The flow passes through a third party you cannot drive — Google sign-in,
  PayMongo's hosted checkout with real card entry.
- They reported something you cannot reproduce. Their browser state *is* the
  evidence; re-running your own check answers a different question.
- The judgment is subjective — does this look right, is the spacing sensible.
- The action has real external consequences, like a live-mode payment.

**Offer, do not assume.** Opening a window puts something on their screen and
waits on them. Say in one line what you would check and let them choose, rather
than launching a browser unprompted:

```bash
node scripts/edge-google-session.mjs http://localhost:3000/billing
```

`smoke-test.mjs --headed` is the middle ground: you still drive it, they can
watch.

## Passing your own check is not proof their problem is fixed

This is the trap most worth remembering, and it cost several rounds on the
billing bug.

A headless run uses a session you seeded, in a fresh browser context, with an
empty cache. That is a different environment from the reporter's browser in
exactly the ways that tend to matter — cached responses, an older session, a
page rendered before your change landed. Passing that check and replying "it
works" is asserting something you did not test.

When a report and your verification disagree, stop re-verifying and get data
from their side instead. Add temporary server-side logging of what was resolved
and returned, keyed by something identifying — user id, user agent,
`sec-fetch-mode` to tell a page fetch from an address-bar visit — have them
reload once, then read what their request actually got. Remove it afterward.

That turns "it should work" into evidence, usually in one round trip.

## Do not try to sign in through Google

Every authenticated page sits behind Google OAuth, and Google refuses sign-in
from automation-controlled browsers — a Playwright window gets "this browser or
app may not be secure" regardless of which profile it loads. Typing the password
by hand into that window fails identically, because the check reads automation
flags in the browser runtime, not anything about the profile.

Things that do **not** work, and are not worth trying:

- Pointing Playwright at a real Edge or Chrome profile
- Copying cookies, autofill, or saved passwords into the automation profile
- Creating a fresh Google account for testing (creation needs human verification)

Seed a session directly instead. The OAuth flow only ever produces one artifact
— a signed `better-auth.session_token` cookie — so mint that and skip the rest.

## Getting an authenticated browser

```bash
node scripts/seed-test-session.mjs <email>   # writes .auth-session-cookie
node scripts/edge-google-session.mjs                              # opens on /
node scripts/edge-google-session.mjs http://localhost:3000/billing  # or a path
```

`seed-test-session.mjs` writes a session row and signs the cookie exactly as
better-auth does, so the app treats it as a normal login. It lasts 7 days, is
gitignored, and every other browser script reads that same file. Sessions it
creates are tagged `playwright-local-testing` in `userAgent`; `--clean` removes
them and deletes the cookie.

Pass an email when the database has more than one user — the script lists them
and stops rather than guessing.

## Checking routes automatically

```bash
node scripts/smoke-test.mjs                    # all routes, headless
node scripts/smoke-test.mjs --headed           # watch it
node scripts/smoke-test.mjs --shots <dir>      # full-page screenshots
```

Reports console errors, uncaught page errors, failed requests, and any
unexpected redirect, per route. It uses a throwaway browser context rather than
the persistent profile, so it runs fine while a window from
`edge-google-session.mjs` is open.

## Practical traps

**The dev server may not be on port 3000.** `next dev` silently moves to 3001
when 3000 is taken, which happens whenever an old server is still running. Two
servers from this repo at once also means edits appear to do nothing, because
the browser is talking to the other one. Check first:

```bash
netstat -ano | grep ":300"
```

**Scripts must live inside the repo.** Node resolves `node_modules` by walking
up from the script's own path, so a Playwright script written to a temp or
scratchpad directory fails with `ERR_MODULE_NOT_FOUND`. Put throwaway scripts in
`scripts/` and delete them after.

**A folder named `_something` under `src/app/` is not routable.** Next.js treats
an underscore prefix as a private folder, so a temporary debug route there
returns 404. Name it without the underscore.

**Only one process can hold the persistent profile.** If a browser window is
already open from `edge-google-session.mjs`, a second launch against
`.playwright-edge-profile/` fails on the lock. Close the first, or use a
throwaway context as `smoke-test.mjs` does.

**Delete the artifacts when finished.** `.auth-session-cookie` is a live
credential and `.playwright-edge-profile/` grows past 60 MB. Both are
gitignored, neither should outlive the task.

## Related

Showing a feature you just built — staging the state it needs, pacing the walk
so a person can follow it, capturing what it produced — see the `demo-feature`
skill.

Testing the PayMongo Pro upgrade flow has its own constraints — see the
`test-billing` skill.
