// Local testing helper: force every demo sandbox to be already expired, so the
// cleanup cron has something to sweep. Also the fastest way to clear sandboxes
// left behind by local testing.
//
//   node scripts/expire-demo-sandboxes.mjs
//   then: curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/demo-cleanup

import { MongoClient } from "mongodb";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}

const client = new MongoClient(env.MONGODB_URI);
await client.connect();
const db = client.db(env.MONGODB_DB_NAME || "credit-management");

const res = await db
  .collection("user")
  .updateMany({ isDemo: true }, { $set: { demoExpiresAt: new Date(Date.now() - 60_000) } });

console.log(`Expired ${res.modifiedCount} demo sandbox(es).`);

const users = await db.collection("user").countDocuments({ isDemo: true });
const ids = (await db.collection("user").find({ isDemo: true }).project({ _id: 1 }).toArray()).map((u) =>
  u._id.toString()
);
const txs = await db.collection("transactions").countDocuments({ user_id: { $in: ids } });
console.log(`Now: ${users} demo user(s), ${txs} demo transaction(s) awaiting sweep.`);

await client.close();
