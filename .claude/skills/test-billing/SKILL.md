---
name: test-billing
description: Test the PayMongo Pro upgrade flow end to end on a local machine — checkout, webhook confirmation, renewal stacking, refund revocation, and the Free/Pro UI states. Use when verifying billing changes, debugging why a payment did not grant Pro, reproducing plan state locally, or when someone reports being charged but still showing as Free.
---

# Testing the billing flow locally

Two constraints make this flow impossible to exercise the obvious way. Both
have workarounds already committed to `scripts/`; neither is worth
rediscovering.

**PayMongo cannot reach `localhost`.** Paying on the hosted checkout page
succeeds on their side, but the webhook that confirms it never arrives, so the
`Payment` row stays `pending` forever and the user never becomes Pro. Nothing
is broken — the confirmation just has to be delivered by hand.

**Google blocks sign-in from automation-controlled browsers.** A Playwright
window gets "this browser may not be secure" no matter whose profile it loads,
and typing the password manually into that window fails the same way. Copying
browser profiles or autofill data does not help, because the check reads
automation flags in the browser runtime. Skip the OAuth flow entirely instead.

## Getting a logged-in browser

```bash
node scripts/seed-test-session.mjs <email>   # writes .auth-session-cookie
node scripts/edge-google-session.mjs http://localhost:3000/billing
```

`seed-test-session.mjs` creates a session row and signs the cookie exactly the
way better-auth does, so the app accepts it like any real login. The cookie is
gitignored and lasts 7 days. Sessions it creates are tagged
`playwright-local-testing` in `userAgent`; `--clean` removes them.

Everything else that needs a browser reads that same cookie file.

## Walking the payment flow

1. Click **Upgrade to Pro**. This calls PayMongo's real test API and creates a
   genuine checkout session, plus a `pending` row keyed by that session id.
2. Pay with PayMongo's test card `4343 4343 4343 4345`, any future expiry, any
   CVC. You land back on `/billing?status=success`.
3. Deliver the confirmation PayMongo cannot:

```bash
node scripts/simulate-paymongo-webhook.mjs            # confirm newest pending
node scripts/simulate-paymongo-webhook.mjs --refund   # revoke via refund event
node scripts/simulate-paymongo-webhook.mjs --status   # list payment rows
node scripts/simulate-paymongo-webhook.mjs --reset    # delete paid rows, back to Free
```

4. Reload `/billing`. Pro shows a PRO badge, 200/3000 limits, an "Active until"
   date, and an "Extend Pro pass" button.

To see renewal stacking, upgrade again while Pro is active and confirm it. The
new expiry lands 365 days past the existing one, not 365 days from today.

## Always reset when done

A simulated confirmation grants real entitlement without real payment. Leave
one behind and later testing is reasoning about a lie.

```bash
node scripts/simulate-paymongo-webhook.mjs --reset
```

Abandoned `pending` rows are harmless — only a `paid` row with a future
`expires_at` grants Pro.

## Checking nothing else broke

```bash
node scripts/smoke-test.mjs              # every route, reports console/page/network errors
node scripts/verify-billing-refresh.mjs  # regression test for the stale-plan cache bug
```

## Traps worth knowing

**The simulator's signature check is not proof.** It signs with whatever
`PAYMONGO_WEBHOOK_SECRET` holds, so both sides agree and verification passes
even when that value is wrong. A real signing secret is not a `pk_` publishable
key. If production webhooks 401, this is why — and the symptom is customers
paying and staying on Free.

**Confirm which server you are hitting.** `next dev` silently moves to 3001
when 3000 is taken, which happens whenever an old server is still running.
Check `netstat -ano | grep ":300"` before concluding a change did nothing.

**Per-user API responses must send `Cache-Control: no-store`.** Without it the
browser may heuristically cache a 200, and the page renders a plan the user
already paid to change. The giveaway is that visiting the endpoint in the
address bar shows the truth while the page disagrees, because a navigation
revalidates and a cached subresource fetch does not.

**Verify against the reporter's browser, not your own.** A check that passes
with your own seeded cookie, in a fresh context with an empty cache, says
nothing about what the reporter sees — plan state is exactly the kind of thing
a stale cache or an older session gets wrong. See "Passing your own check is not
proof their problem is fixed" in the `run-app` skill for how to get evidence
from their side.
