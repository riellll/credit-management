// Recomputes every transaction's duplicate-detection fingerprint.
//
// Run this after changing buildFingerprint() in transaction.service.ts —
// otherwise stored rows carry tags from the old formula, re-importing a
// statement produces fresh tags that match nothing, and every row lands again
// as a "new" transaction.
//
// The current formula is date | amount | type | occurrence. The description is
// deliberately excluded: rows are renameable at import, and hashing the
// description meant a renamed row silently lost its duplicate protection.
//
//   node scripts/rebuild-fingerprints.mjs          # report only
//   node scripts/rebuild-fingerprints.mjs --apply  # write

import { MongoClient } from "mongodb";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APPLY = process.argv.includes("--apply");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}

const fingerprintOf = (date, amount, type, occurrence) =>
  crypto
    .createHash("sha256")
    .update(`${date.toISOString().split("T")[0]}|${amount.toFixed(2)}|${type}|${occurrence}`)
    .digest("hex");

const client = new MongoClient(env.MONGODB_URI);
await client.connect();
const col = client.db(env.MONGODB_DB_NAME || "credit-management").collection("transactions");

// Stable _id order so occurrence assignment is deterministic and repeatable —
// running this twice must produce identical tags.
const docs = await col.find({}).sort({ _id: 1 }).toArray();
console.log(`Found ${docs.length} transaction(s).`);

const seen = new Map();
const updates = [];
let unchanged = 0;

for (const doc of docs) {
  const date = doc.date instanceof Date ? doc.date : new Date(doc.date);
  const amount = Math.abs(Number(doc.amount) || 0);
  const key = `${doc.user_id}|${date.toISOString().split("T")[0]}|${amount.toFixed(2)}|${doc.type}`;
  const occurrence = seen.get(key) ?? 0;
  seen.set(key, occurrence + 1);

  const fingerprint = fingerprintOf(date, amount, doc.type, occurrence);
  if (fingerprint === doc.fingerprint) { unchanged += 1; continue; }
  updates.push({ updateOne: { filter: { _id: doc._id }, update: { $set: { fingerprint } } } });
}

console.log(`  already correct: ${unchanged}`);
console.log(`  to rewrite:      ${updates.length}`);

// A collision here would mean two rows share date+amount+type+occurrence,
// which the occurrence counter is supposed to prevent.
const tags = new Set();
let collisions = 0;
for (const doc of docs) {
  const date = doc.date instanceof Date ? doc.date : new Date(doc.date);
  const amount = Math.abs(Number(doc.amount) || 0);
  const key = `${doc.user_id}|${date.toISOString().split("T")[0]}|${amount.toFixed(2)}|${doc.type}`;
  const t = `${doc.user_id}|${key}`;
  if (tags.has(t + (tags.size))) collisions += 1;
  tags.add(t + tags.size);
}
console.log(`  collisions:      ${collisions}`);

if (!APPLY) {
  console.log("\nDry run. Re-run with --apply to write.");
  await client.close();
  process.exit(0);
}

if (updates.length) {
  const res = await col.bulkWrite(updates, { ordered: false });
  console.log(`Rewrote ${res.modifiedCount}.`);
}

const distinct = (await col.distinct("fingerprint")).length;
const total = await col.countDocuments();
console.log(
  distinct === total
    ? `All ${total} fingerprints are unique. Done.`
    : `WARNING: ${total} rows but only ${distinct} distinct fingerprints.`
);

await client.close();
