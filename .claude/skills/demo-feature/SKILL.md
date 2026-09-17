---
name: demo-feature
description: Demo a feature you just built by driving it in a real browser — stage the state it needs, walk the flow at watchable speed, capture each step, and report the values it actually produced. Use after implementing or changing anything user-facing, when asked to show a feature working, walk through what you built, or prove a change behaves correctly before opening a PR.
---

# Demoing a feature you just built

Getting an authenticated browser is covered by the `run-app` skill — read that
first for the session-seeding commands and the traps. This is the layer above:
showing that a specific change works.

## Demo what changed, not everything

Replaying the whole app every time is slow and buries the thing under review.
Split it:

- **The feature you changed** — drive it properly, including the paths below.
- **Everything else** — `node scripts/smoke-test.mjs`, which walks every route
  and reports console errors, page errors and failed requests.

One deep demo plus a smoke pass is proportionate. A tour of all five pages
proves less about the change than a single careful walk through it.

## Staging the state is the hard part

Most features are invisible until the data says the right thing, and this is
where the time goes. Before writing any browser code, ask what state makes the
feature appear at all.

**Pick values that make the behaviour legible.** A renewal dialog with 5 days
remaining proves far less than one with 300, because the arithmetic it performs
is the point. Choose numbers where a wrong answer would be obvious.

**Watch for `livemode` when staging billing state.** Plan lookups filter on it,
and its value follows the `PAYMONGO_SECRET_KEY` prefix. A row written while the
key was `sk_test_` is `livemode: false` and will not grant Pro once the key is
`sk_live_`, so a staged row can look correct in the database and still leave the
UI on the Free plan. See the `test-billing` skill.

**Revert every staged row afterwards.** Fabricated state that outlives the demo
poisons the next round of testing, which then reasons from a premise that was
never true.

## Driving it so a person can watch

```js
const browser = await chromium.launch({
  channel: "msedge",
  headless: false,   // they are watching
  slowMo: 400,       // default speed is an unreadable blur
});
```

At each step, take a screenshot **and** pull the text out:

```js
await page.screenshot({ path: `${SHOTS}/02-modal.png` });
console.log(await page.locator('[role="dialog"]').innerText());
```

The screenshot is for them; the extracted text is for you. It is the difference
between reporting "the dialog opened" and reporting the dates and amounts it
actually computed — which is what tells you the logic is right rather than the
markup merely rendering.

## Demo the negative path too

A walk-through that only shows the happy path proves half the feature. Include
whichever of these apply:

- The cancel or dismiss route, and that it leaves no side effect
- The state where the feature should **not** appear at all
- What an error renders as

For the extend-confirmation dialog that meant clicking Cancel and showing it
dismissed with no charge and no navigation — because the whole point of a
confirmation is that declining it does nothing.

## Afterwards

Put throwaway demo drivers in `scripts/` so Node can resolve `playwright`, and
delete them once done — they are written for one feature and do not generalise.
Then revert any staged data and say plainly what you changed and put back.
