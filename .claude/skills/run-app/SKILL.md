---
name: run-app
description: Launch, open, or drive this app in a real browser — screenshot a page, confirm a UI change renders, check a route for console or network errors, or reproduce something a user reported. Covers how to get an authenticated browser session, which is not obvious here because Google blocks automated sign-in. Use before attempting any Playwright or browser automation against this project.
---

# Running this app in a browser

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

Testing the PayMongo Pro upgrade flow has its own constraints — see the
`test-billing` skill.
