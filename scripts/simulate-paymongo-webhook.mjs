// Local dev helper — simulates the PayMongo webhook that confirms a payment.
//
// PayMongo can't reach http://localhost, so after paying on the hosted checkout
// page your Payment row stays `pending` forever locally. This sends the same
// event PayMongo would send, signed the same way, to your local webhook route.
//
// It signs with PAYMONGO_WEBHOOK_SECRET from .env.local. Because both sides use
// the same value, this verifies locally even if that value is wrong — it does
// NOT prove real deliveries will verify. For production you need the actual
// signing secret from the PayMongo dashboard (Developers -> Webhooks).
//
// Usage:
//   node scripts/simulate-paymongo-webhook.mjs            confirm newest pending payment
//   node scripts/simulate-paymongo-webhook.mjs --session cs_abc123
//   node scripts/simulate-paymongo-webhook.mjs --refund   refund the newest paid payment
//   node scripts/simulate-paymongo-webhook.mjs --reset    delete paid rows (back to Free)
//   node scripts/simulate-paymongo-webhook.mjs --status   just show current state

import { MongoClient } from "mongodb";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BASE = process.env.APP_URL || "http://localhost:3000";

// Mirrors dotenv: strip an inline `# comment` that follows whitespace.
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].split(/\s+#/)[0].trim();
}

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const valueOf = (f) => (args.indexOf(f) !== -1 ? args[args.indexOf(f) + 1] : null);

const client = new MongoClient(env.MONGODB_URI);
await client.connect();
const db = client.db(env.MONGODB_DB_NAME || "credit-management");
const payments = db.collection("payments");

function describe(rows) {
  if (rows.length === 0) return "  (none)";
  return rows
    .map(
      (r) =>
        `  ${r.status.padEnd(8)} ${r.checkout_session_id}  ${
          r.expires_at ? `expires ${r.expires_at.toISOString().slice(0, 10)}` : ""
        }`,
    )
    .join("\n");
}

const all = await payments.find({}).sort({ createdAt: -1 }).toArray();
console.log("Payment rows:");
console.log(describe(all));

if (has("--status")) {
  await client.close();
  process.exit(0);
}

if (has("--reset")) {
  const r = await payments.deleteMany({ status: "paid" });
  console.log(`\nDeleted ${r.deletedCount} paid row(s). Reload /billing — you're back on Free.`);
  await client.close();
  process.exit(0);
}

async function post(event) {
  const body = JSON.stringify(event);
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto
    .createHmac("sha256", env.PAYMONGO_WEBHOOK_SECRET)
    .update(`${ts}.${body}`)
    .digest("hex");

  const res = await fetch(`${BASE}/api/webhooks/paymongo`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Paymongo-Signature": `t=${ts},te=${sig}` },
    body,
  });
  console.log(`\nwebhook responded ${res.status}: ${await res.text()}`);
}

if (has("--refund")) {
  const paid = all.find((r) => r.status === "paid" && r.payment_id);
  if (!paid) {
    console.error("\nNo paid row with a payment_id to refund.");
    await client.close();
    process.exit(1);
  }
  console.log(`\nRefunding payment ${paid.payment_id}...`);
  await post({
    data: {
      id: `evt_local_${crypto.randomUUID()}`,
      attributes: {
        type: "payment.refunded",
        livemode: false,
        data: { id: paid.payment_id },
      },
    },
  });
} else {
  const sessionId = valueOf("--session") || all.find((r) => r.status === "pending")?.checkout_session_id;
  if (!sessionId) {
    console.error("\nNo pending payment found. Click 'Upgrade to Pro' in the app first.");
    await client.close();
    process.exit(1);
  }
  console.log(`\nConfirming checkout ${sessionId}...`);
  await post({
    data: {
      id: `evt_local_${crypto.randomUUID()}`,
      attributes: {
        type: "checkout_session.payment.paid",
        livemode: false,
        data: {
          id: sessionId,
          attributes: { payments: [{ id: `pay_local_${crypto.randomUUID().slice(0, 8)}` }] },
        },
      },
    },
  });
}

const after = await payments.find({}).sort({ createdAt: -1 }).toArray();
console.log("\nAfter:");
console.log(describe(after));
console.log("\nReload /billing in the browser to see the change.");

await client.close();
