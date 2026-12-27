// Local-only verification for demo mode. Walks the whole sandbox flow the way
// a visitor would: open /demo with no session, then check each page renders
// real seeded data and that checkout is blocked.
//
//   node scripts/verify-demo-mode.mjs [baseUrl]

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.argv[2] ?? "http://localhost:3000";

const results = [];
function check(name, passed, detail = "") {
  results.push({ name, passed, detail });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
page.setDefaultNavigationTimeout(60_000);

const consoleErrors = [];
const failedRequests = [];
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push(String(e)));
page.on("requestfailed", (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ""}`));

// ── 1. Cold visit to /demo mints a sandbox and lands on the dashboard ────────
await page.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
await page.waitForURL((u) => !u.pathname.startsWith("/demo"), { timeout: 30_000 }).catch(() => {});

check("/demo redirects into the app", new URL(page.url()).pathname === "/", `landed on ${new URL(page.url()).pathname}`);

const cookies = await ctx.cookies();
const sessionCookie = cookies.find((c) => c.name.endsWith("better-auth.session_token"));
check("session cookie was set", Boolean(sessionCookie), sessionCookie ? sessionCookie.name : "none found");

// ── 2. Billing status reports the demo plan ─────────────────────────────────
const billing = await page.evaluate(async () => {
  const r = await fetch("/api/billing/status", { cache: "no-store" });
  return { status: r.status, body: await r.json() };
});
check("billing status reports plan=demo", billing.body?.plan === "demo", `got "${billing.body?.plan}"`);
check("demo AI limit is 10/day", billing.body?.limits?.daily === 10, `got ${billing.body?.limits?.daily}`);
check("sandbox has an expiry", Boolean(billing.body?.expiresAt), billing.body?.expiresAt ?? "null");

// ── 3. Seeded data actually landed ─────────────────────────────────────────
const txs = await page.evaluate(async () => {
  const r = await fetch("/api/transactions", { cache: "no-store" });
  return r.json();
});
const statements = txs.transactions ?? [];
const rowCount = statements.reduce((n, s) => n + (s.data?.length ?? 0), 0);
check("three statements were seeded", statements.length === 3, `got ${statements.length}`);
check("transactions were seeded", rowCount > 90, `got ${rowCount} rows`);

const future = statements
  .flatMap((s) => s.data ?? [])
  .filter((d) => d.date && new Date(d.date) > new Date());
check("no transaction is dated in the future", future.length === 0, `${future.length} future-dated`);

// ── 4. Checkout is refused for a sandbox ───────────────────────────────────
const checkout = await page.evaluate(async () => {
  const r = await fetch("/api/checkout", { method: "POST" });
  return { status: r.status, body: await r.json().catch(() => null) };
});
check("POST /api/checkout is blocked", checkout.status === 403, `HTTP ${checkout.status}`);

// ── 5. Every dashboard page renders ────────────────────────────────────────
for (const path of ["/", "/transactions", "/analytics", "/reports", "/billing"]) {
  const res = await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  const landed = new URL(page.url()).pathname;
  check(`${path} renders`, (res?.status() ?? 0) < 400 && landed === path, `HTTP ${res?.status()} at ${landed}`);
}

// The banner and the blocked button are the two demo-specific bits of UI.
await page.goto(`${BASE}/billing`, { waitUntil: "domcontentloaded" });
// The banner renders off the billing query, so wait for it rather than
// sampling the instant the document loads.
const banner = page.getByText(/logged in to a demo account with sample data/i);
check("demo banner is visible", await banner.waitFor({ state: "visible", timeout: 15_000 }).then(() => true).catch(() => false));
check(
  "extend button is disabled",
  await page.getByRole("button", { name: /checkout is disabled in the demo/i }).isDisabled().catch(() => false)
);

// ── 6. A second visitor gets their own sandbox ─────────────────────────────
const ctx2 = await browser.newContext();
const page2 = await ctx2.newPage();
page2.setDefaultNavigationTimeout(60_000);
await page2.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
await page2.waitForURL((u) => !u.pathname.startsWith("/demo"), { timeout: 30_000 }).catch(() => {});
const who = await Promise.all(
  [page, page2].map((p) => p.evaluate(async () => (await (await fetch("/api/auth/get-session")).json())?.user?.id))
);
check("two visitors get separate sandboxes", who[0] && who[1] && who[0] !== who[1], `${who[0]} vs ${who[1]}`);

// ── 7. An already-signed-in visitor is not swapped into a sandbox ───────────
await page.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
const afterSecondVisit = await page.evaluate(async () =>
  (await (await fetch("/api/auth/get-session")).json())?.user?.id
);
check("revisiting /demo keeps the existing session", afterSecondVisit === who[0], `${afterSecondVisit} vs ${who[0]}`);

// ── 8. "Exit demo" deletes the sandbox, not just the session ───────────────
await page2.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
await page2
  .waitForFunction(() => document.body.innerText.includes("total transactions"), { timeout: 45_000 })
  .catch(() => {});
const exitBtn = page2.getByRole("button", { name: /^exit demo$/i });
// It reads "Sign Out" until the account type has loaded.
await exitBtn.waitFor({ timeout: 15_000 }).catch(() => {});
check("sandbox offers 'Exit demo', not 'Sign Out'", (await exitBtn.count()) === 1);

await exitBtn.click().catch(() => {});
await page2.waitForURL((u) => u.pathname === "/login", { timeout: 45_000 }).catch(() => {});
check("exiting lands on /login", new URL(page2.url()).pathname === "/login", `at ${new URL(page2.url()).pathname}`);

// The purge deletes the session rows too, so the old cookie must be inert.
await page2.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
await page2.waitForTimeout(2500);
check(
  "the exited sandbox's cookie no longer opens the app",
  new URL(page2.url()).pathname === "/login",
  `at ${new URL(page2.url()).pathname}`
);

// ── 9. An expired-but-unswept sandbox stays coherent ───────────────────────
// Expiry marks a sandbox for deletion but does not end its session, so there
// is a window up to one cron interval wide where it is expired and still
// signed in. It previously downgraded to 'free' there, which stripped the demo
// UI and offered to "renew" a Pro pass the visitor never had.
const ctx3 = await browser.newContext();
const page3 = await ctx3.newPage();
page3.setDefaultNavigationTimeout(60_000);
await page3.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
await page3.waitForURL((u) => !u.pathname.startsWith("/demo"), { timeout: 30_000 }).catch(() => {});
const expiredId = await page3.evaluate(async () =>
  (await (await fetch("/api/auth/get-session")).json())?.user?.id
);

const { MongoClient, ObjectId } = await import("mongodb");
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
const mongo = new MongoClient(env.MONGODB_URI);
await mongo.connect();
await mongo
  .db(env.MONGODB_DB_NAME || "credit-management")
  .collection("user")
  .updateOne(
    { _id: ObjectId.createFromHexString(expiredId) },
    { $set: { demoExpiresAt: new Date(Date.now() - 60_000) } }
  );
await mongo.close();

const expiredPlan = await page3.evaluate(async () => {
  const r = await fetch("/api/billing/status", { cache: "no-store" });
  return (await r.json())?.plan;
});
check("an expired sandbox still reports plan=demo", expiredPlan === "demo", `got "${expiredPlan}"`);

await page3.goto(`${BASE}/billing`, { waitUntil: "domcontentloaded" });
await page3.waitForFunction(() => !document.body.innerText.includes("Loading plan"), { timeout: 40_000 }).catch(() => {});
await page3.waitForTimeout(1500);
const expiredBody = await page3.locator("main").innerText();
check(
  "expired sandbox is not offered a Pro renewal",
  !/Pro expired .* renew anytime/.test(expiredBody),
  "billing still showed the lapsed-Pro copy"
);
check(
  "expired sandbox still cannot reach checkout",
  await page3
    .getByRole("button", { name: /checkout is disabled in the demo/i })
    .isDisabled()
    .catch(() => false)
);
check("expired sandbox still shows the banner", (await page3.locator('[role="status"]').count()) === 1);

console.log("\n--- console errors ---");
console.log(consoleErrors.length ? consoleErrors.slice(0, 10).join("\n") : "none");
console.log("--- failed requests ---");
console.log(failedRequests.length ? failedRequests.slice(0, 10).join("\n") : "none");

const failed = results.filter((r) => !r.passed);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);

await browser.close();
process.exit(failed.length ? 1 : 0);
