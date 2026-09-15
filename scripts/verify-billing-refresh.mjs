// Regression test for the stale-plan bug.
//
// Symptom: /api/billing/status sent no Cache-Control header, so the browser
// could heuristically cache a "free" response. After paying, the billing page
// kept showing Free even across reloads, while hitting the URL directly (a
// navigation, not a cached subresource fetch) showed Pro.
//
// This reproduces the exact conditions: ONE browser context — so the HTTP cache
// carries across navigations, which a fresh context would hide — loads Billing
// while Free, flips the plan out of band via the webhook, reloads, and checks
// that the page reflects the new plan.
//
// Usage: node scripts/verify-billing-refresh.mjs

import { chromium } from "playwright";
import { MongoClient } from "mongodb";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BASE = process.env.APP_URL || "http://localhost:3000";

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].split(/\s+#/)[0].trim();
}

const cookie = fs.readFileSync(path.join(ROOT, ".auth-session-cookie"), "utf8").trim();

const mongo = new MongoClient(env.MONGODB_URI);
await mongo.connect();
const payments = mongo.db(env.MONGODB_DB_NAME || "credit-management").collection("payments");

async function planOnPage(page) {
  await page.waitForFunction(
    () => !document.body.innerText.includes("Loading plan"),
    null,
    { timeout: 15000 },
  );
  const text = await page.locator("body").innerText();
  if (text.includes("Spendwise Pro") && text.includes("Active until")) return "pro";
  if (text.includes("Free plan")) return "free";
  return `unknown: ${text.slice(0, 120)}`;
}

async function confirmNewestPending() {
  const pending = await payments.find({ status: "pending" }).sort({ createdAt: -1 }).limit(1).toArray();
  if (pending.length === 0) throw new Error("no pending payment row to confirm");
  const body = JSON.stringify({
    data: {
      id: `evt_verify_${crypto.randomUUID()}`,
      attributes: {
        type: "checkout_session.payment.paid",
        livemode: false,
        data: {
          id: pending[0].checkout_session_id,
          attributes: { payments: [{ id: `pay_verify_${crypto.randomUUID().slice(0, 8)}` }] },
        },
      },
    },
  });
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", env.PAYMONGO_WEBHOOK_SECRET).update(`${ts}.${body}`).digest("hex");
  const res = await fetch(`${BASE}/api/webhooks/paymongo`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Paymongo-Signature": `t=${ts},te=${sig}` },
    body,
  });
  if (!res.ok) throw new Error(`webhook returned ${res.status}`);
  return pending[0].checkout_session_id;
}

const browser = await chromium.launch({ channel: "msedge", headless: true });
const ctx = await browser.newContext();
await ctx.addCookies([
  { name: "better-auth.session_token", value: cookie, url: BASE, httpOnly: true, sameSite: "Lax" },
]);

const results = [];
try {
  // Start from Free so the browser caches a "free" body, as in the original bug.
  const removed = await payments.deleteMany({ status: "paid" });
  console.log(`Reset: removed ${removed.deletedCount} paid row(s).`);

  const page = await ctx.newPage();
  await page.goto(`${BASE}/billing`, { waitUntil: "networkidle" });
  const before = await planOnPage(page);
  results.push(["page shows Free before payment", before === "free", before]);

  const session = await confirmNewestPending();
  console.log(`Confirmed ${session} out of band.`);

  // Same context, same HTTP cache — this is what used to serve a stale body.
  await page.reload({ waitUntil: "networkidle" });
  const after = await planOnPage(page);
  results.push(["page shows Pro after reload", after === "pro", after]);

  // And without a reload: refocus should now refetch.
  const page2 = await ctx.newPage();
  await page2.goto(`${BASE}/billing`, { waitUntil: "networkidle" });
  const fresh = await planOnPage(page2);
  results.push(["new tab shows Pro", fresh === "pro", fresh]);
} finally {
  await browser.close();
  await mongo.close();
}

let failed = 0;
for (const [name, pass, detail] of results) {
  if (!pass) failed += 1;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}  [saw: ${detail}]`);
}
console.log(failed === 0 ? "\nStale-plan bug is fixed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
